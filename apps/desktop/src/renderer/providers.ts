import { useSyncExternalStore } from "react";
import type { Provider, TextModel } from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Effect from "effect/Effect";
import type { ProviderInfo, UsageRow } from "@hephaistos/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  type Preference,
  ProviderSettings,
  availableTextModel,
  defaults,
} from "./modelPreferences.ts";
import * as Atom from "effect/reactivity/Atom";
import { Session, runtime } from "./atoms.ts";

export const ids = ["codex", "claude"] as const;
export const names = { codex: "Codex", claude: "Claude Code" };
export const colors = { codex: "var(--color-ink)", claude: "var(--color-mark)" };
export function displayName(id: Provider, pref: Preference) {
  return pref.displayName?.trim() || names[id];
}
export function useProviderNames() {
  const prefs = usePreferences();
  return { codex: displayName("codex", prefs.codex), claude: displayName("claude", prefs.claude) };
}
const key = "provider-settings-v1";
const decode = Schema.decodeOption(Schema.fromJsonString(ProviderSettings));
const initial = decode(localStorage.getItem(key) ?? "");
let prefs: ProviderSettings = Option.getOrElse(initial, () => ({
  codex: defaults,
  claude: defaults,
}));
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function save(settings: ProviderSettings) {
  const next = { ...settings, textModel: availableTextModel(settings) };
  localStorage.setItem(key, JSON.stringify(next));
  prefs = next;
  for (const fn of listeners) fn();
}
export function change(id: Provider, patch: Partial<Preference>) {
  save({ ...prefs, [id]: { ...prefs[id], ...patch } });
}
export function setTextModel(textModel: TextModel | undefined) {
  save({ ...prefs, textModel });
}
export const usePreferences = () => useSyncExternalStore(subscribe, () => prefs);
export const logoutAtom = Atom.family((provider: Provider) =>
  runtime.fn(() => Session.use(({ client }) => client.providerLogout({ provider }))),
);
export const loginAtom = Atom.family((provider: Provider) =>
  runtime.fn(() => Session.use(({ client }) => client.providerLogin({ provider }))),
);
export type Days = 1 | 7 | 30 | 90;
export type Metric = "Cost" | "Tokens" | "Limits";
export type Filter = Provider | "all";
type Report = {
  provider: Provider;
  info: ProviderInfo | null;
  rows: readonly UsageRow[];
  skipped: number;
};
function cached<A, E>(source: Atom.Atom<AsyncResult.AsyncResult<A, E>>) {
  return source.pipe(Atom.setIdleTTL("5 minutes"), Atom.swr({ staleTime: "2 minutes" }));
}
function sources(provider: Provider) {
  const account = (limits: boolean) =>
    cached(runtime.atom(Session.use(({ client }) => client.providerInfo({ provider, limits }))));
  const limits = account(true);
  const profile = account(false);
  const reports = Atom.family((days: Days) =>
    cached(
      runtime.atom(
        Session.use(({ client }) =>
          client.providerUsage({ provider, days }).pipe(
            Effect.map((result): Report => ({
              provider,
              info: null,
              rows: result.rows,
              skipped: result.skipped,
            })),
          ),
        ),
      ),
    ),
  );
  const windows = Atom.map(
    limits,
    AsyncResult.map((info): Report => ({ provider, info, rows: [], skipped: 0 })),
  );
  return { limits, profile, reports, windows };
}
const queries = { codex: sources("codex"), claude: sources("claude") };
export function accountChanged(id: Provider) {
  queries[id] = sources(id);
  change(id, { models: [] });
}
const inactive = Atom.make(AsyncResult.success<Report | null>(null));
function useSources(id: Provider) {
  return useSyncExternalStore(subscribe, () => queries[id]);
}
export function useProviderAtom(id: Provider, usage: boolean) {
  const query = useSources(id);
  return usage ? query.limits : query.profile;
}
export const useReportAtom = (
  provider: Provider,
  filter: Filter,
  days: Days | 0,
): Atom.Atom<AsyncResult.AsyncResult<Report | null, unknown>> => {
  const query = useSources(provider);
  if (filter !== "all" && filter !== provider) return inactive;
  return days === 0 ? query.windows : query.reports(days);
};
