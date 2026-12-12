import { useSyncExternalStore } from "react";
import { AgentModels, type Provider } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { Preference, defaults } from "./modelPreferences.ts";

const key = "provider-settings-v1";
const decode = Schema.decodeOption(
  Schema.fromJsonString(Schema.Struct({ codex: Preference, claude: Preference })),
);
const access = Schema.encodeSync(AgentModels);
const initial = decode(localStorage.getItem(key) ?? "");
let prefs = Option.getOrElse(initial, () => ({ codex: defaults, claude: defaults }));
const listeners = new Set<() => void>();
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function change(id: Provider, patch: Partial<Preference>) {
  const next = { ...prefs, [id]: { ...prefs[id], ...patch } };
  localStorage.setItem(key, JSON.stringify(next));
  prefs = next;
  for (const fn of listeners) fn();
}
export const usePreferences = () => useSyncExternalStore(subscribe, () => prefs);

export const syncAgentModels = Effect.fn("Session.syncAgentModels")(function* (
  save: (input: { providers: AgentModels }) => Effect.Effect<void, Error>,
) {
  const changes = yield* Queue.sliding<void>(1);
  yield* Effect.acquireRelease(
    Effect.sync(() => subscribe(() => Queue.offerUnsafe(changes, undefined))),
    (unsubscribe) => Effect.sync(unsubscribe),
  );
  const update = Effect.suspend(() => save({ providers: access(prefs) }));
  yield* update;
  yield* Queue.take(changes).pipe(Effect.andThen(update), Effect.forever, Effect.forkScoped);
});
