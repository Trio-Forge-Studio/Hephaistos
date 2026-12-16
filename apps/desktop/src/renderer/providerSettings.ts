import { useSyncExternalStore } from "react";
import {
  AgentModels,
  type AgentModelSettings,
  type Provider,
  type Model,
  type TextModel,
} from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import {
  type Preference,
  ProviderSettings,
  availableTextModel,
  availableScriptModel,
  availableOwnCleanupModel,
  defaults,
} from "./modelPreferences.ts";

const key = "provider-settings-v1";
const decode = Schema.decodeOption(Schema.fromJsonString(ProviderSettings));
const access = Schema.encodeSync(AgentModels);
const initial = decode(globalThis.localStorage?.getItem(key) ?? "");
let prefs: ProviderSettings = Option.getOrElse(initial, () => ({
  codex: defaults,
  claude: defaults,
}));
const listeners = new Set<() => void>();
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function save(settings: ProviderSettings) {
  const next = {
    ...settings,
    textModel: availableTextModel(settings),
    scriptModel: availableScriptModel(settings),
    cleanupModel: availableOwnCleanupModel(settings),
  };
  localStorage.setItem(key, JSON.stringify(next));
  prefs = next;
  for (const fn of listeners) fn();
}
export function change(id: Provider, patch: Partial<Preference>) {
  save({ ...prefs, [id]: { ...prefs[id], ...patch } });
}
export function setSuggestNextPrompt(suggestNextPrompt: boolean) {
  save({ ...prefs, suggestNextPrompt });
}
export function setContinueAfterRestart(continueAfterRestart: boolean) {
  save({ ...prefs, continueAfterRestart });
}
export function setTextModel(textModel: TextModel | undefined) {
  save({ ...prefs, textModel });
}
/** Undefined makes dictation cleanup follow the text model. */
export function setCleanupModel(cleanupModel: TextModel | undefined) {
  save({ ...prefs, cleanupModel });
}
export function setScriptModel(scriptModel: TextModel | undefined, models?: readonly Model[]) {
  const provider = scriptModel?.provider;
  save({
    ...prefs,
    ...(provider && models && { [provider]: { ...prefs[provider], models } }),
    scriptModel,
  });
}
/** The settings as they are now, for code outside React. */
export const providerSettings = () => prefs;
export const usePreferences = () =>
  useSyncExternalStore(
    subscribe,
    () => prefs,
    () => prefs,
  );

export const syncAgentModels = Effect.fn("Session.syncAgentModels")(function* (
  sync: (input: AgentModelSettings) => Effect.Effect<void, Error>,
) {
  const changes = yield* Queue.sliding<void>(1);
  yield* Effect.acquireRelease(
    Effect.sync(() => subscribe(() => Queue.offerUnsafe(changes, undefined))),
    (unsubscribe) => Effect.sync(unsubscribe),
  );
  const update = Effect.suspend(() =>
    sync({
      continueAfterRestart: prefs.continueAfterRestart ?? true,
      providers: access(prefs),
      textModel: availableTextModel(prefs),
      scriptModel: availableScriptModel(prefs),
    }),
  );
  yield* update;
  yield* Queue.take(changes).pipe(Effect.andThen(update), Effect.forever, Effect.forkScoped);
});
