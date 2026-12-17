import { registry, messagesAtom } from "./i18n/runtime.ts";
import {
  availableModels,
  modelEffort,
  Model,
  ModelAccess,
  ModelId,
  ReasoningEffort,
  TextModel,
  type TurnOptions,
} from "@rofoundry/contracts";
import * as Schema from "effect/Schema";

export const Preference = Schema.Struct({
  ...ModelAccess.fields,
  usage: Schema.Boolean,
  models: Schema.Array(Model),
  preferred: Schema.String,
  preferredEffort: Schema.optional(ReasoningEffort),
  displayName: Schema.optional(Schema.String),
  favorites: Schema.optional(Schema.Array(ModelId)),
  order: Schema.optional(Schema.Array(ModelId)),
});
export type Preference = typeof Preference.Type;
export const ProviderSettings = Schema.Struct({
  codex: Preference,
  claude: Preference,
  textModel: Schema.optional(TextModel),
  scriptModel: Schema.optional(TextModel),
  cleanupModel: Schema.optional(TextModel),
  suggestNextPrompt: Schema.optional(Schema.Boolean),
  continueAfterRestart: Schema.optional(Schema.Boolean),
});
export type ProviderSettings = typeof ProviderSettings.Type;
export const defaults: Preference = {
  enabled: true,
  usage: true,
  hidden: [],
  custom: [],
  models: [],
  preferred: "",
};

function ordered(pref: Preference, models: Model[]) {
  const position = new Map(pref.order?.map((id, i) => [id, i]));
  const favorites = new Set(pref.favorites);
  return models.toSorted(
    (a, b) =>
      Number(favorites.has(b.id)) - Number(favorites.has(a.id)) ||
      (position.get(a.id) ?? position.size) - (position.get(b.id) ?? position.size),
  );
}

export function allModels(pref: Preference): Model[] {
  return ordered(pref, availableModels({ ...pref, hidden: [] }, pref.models));
}

export function visibleModels(pref: Preference) {
  return ordered(pref, availableModels(pref, pref.models));
}

export function availableTextModel(settings: ProviderSettings) {
  return availableModel(settings, settings.textModel);
}

export function availableScriptModel(settings: ProviderSettings) {
  return availableModel(settings, settings.scriptModel);
}

/** The model chosen only for dictation cleanup, when it is still available. */
export function availableOwnCleanupModel(settings: ProviderSettings) {
  return availableModel(settings, settings.cleanupModel);
}

/** The model that cleans dictation: its own choice, else the text model. */
export function availableCleanupModel(settings: ProviderSettings) {
  return availableOwnCleanupModel(settings) ?? availableTextModel(settings);
}

/**
 * Cleanup models with the effort they were measured at, best first. The dictation cleanup eval
 * (`apps/server/src/speech/evalCleanup.ts`, December 2026) ranks them by the share of its 218
 * cleanups that passed. Models within one point of each other are ordered by median latency.
 */
export const cleanupRecommendations: readonly TextModel[] = [
  { provider: "claude", model: "claude-opus-5-5", effort: "low" },
  { provider: "claude", model: "claude-sonnet-5-5", effort: "medium" },
  { provider: "codex", model: "gpt-6.1-terra", effort: "low" },
  { provider: "codex", model: "gpt-6-astra", effort: "low" },
  { provider: "codex", model: "gpt-6-luna", effort: "low" },
  { provider: "codex", model: "gpt-5.6-luna", effort: "low" },
  { provider: "claude", model: "claude-haiku-5-5", effort: "low" },
];

/** The best measured cleanup model the enabled providers list, at the effort it was measured at. */
export function recommendedCleanupModel(settings: ProviderSettings) {
  return cleanupRecommendations.find((choice) => {
    const pref = settings[choice.provider];
    const model = visibleModels(pref).find(({ id }) => id === choice.model);
    return (
      pref.enabled &&
      model !== undefined &&
      (!choice.effort || !model.efforts?.length || model.efforts.includes(choice.effort))
    );
  });
}

function availableModel(settings: ProviderSettings, choice?: TextModel) {
  if (!choice) return undefined;
  const pref = settings[choice.provider];
  const model = visibleModels(pref).find(({ id }) => id === choice.model);
  if (!pref.enabled || !model) return undefined;
  const effort = modelEffort(model, choice.effort);
  return { provider: choice.provider, model: choice.model, ...(effort && { effort }) };
}

export function threadModel(
  options: readonly Model[],
  pref: Preference,
  initial: TurnOptions | undefined,
  chosen: TurnOptions,
) {
  const project = options.find((m) => m.id === initial?.model);
  const preferred = options.find((m) => m.id === pref.preferred);
  const fallback = options.find((m) => m.default) ?? options[0];
  const model = chosen.model ?? project?.id ?? preferred?.id ?? fallback?.id ?? "";
  const requested =
    chosen.effort ??
    (chosen.model !== undefined ? undefined : project ? initial?.effort : pref.preferredEffort);
  return {
    model,
    effort: modelEffort(
      options.find((m) => m.id === model),
      requested,
    ),
  };
}

export function visibility(pref: Preference, ids: readonly string[], visible: boolean) {
  const hidden = new Set(pref.hidden);
  for (const id of ids) {
    if (visible) hidden.delete(id);
    else hidden.add(id);
  }
  return {
    hidden: [...hidden],
    ...(hidden.has(pref.preferred) && { preferred: "", preferredEffort: undefined }),
  };
}

export function toggleFavorite(pref: Preference, id: string) {
  const favorites = new Set(pref.favorites);
  if (favorites.has(id)) favorites.delete(id);
  else favorites.add(id);
  return { ...visibility(pref, [id], true), favorites: [...favorites] };
}

export function modelGroups(
  models: readonly Model[],
  hidden: readonly string[],
  favorites: readonly string[] = [],
  t = registry.get(messagesAtom).models,
) {
  const pinned: Model[] = [];
  const regular: Model[] = [];
  const excluded: Model[] = [];
  for (const model of models) {
    if (hidden.includes(model.id)) excluded.push(model);
    else if (favorites.includes(model.id)) pinned.push(model);
    else regular.push(model);
  }
  return [
    { label: t.favorites, rows: pinned },
    { label: pinned.length ? t.allModels : "", rows: regular },
    { label: t.hiddenGroup, rows: excluded },
  ] as const;
}

export function moveModel(
  models: readonly Model[],
  group: readonly Model[],
  index: number,
  direction: -1 | 1,
) {
  const id = group[index]?.id;
  const neighbor = group[index + direction]?.id;
  if (!id || !neighbor) return {};
  return {
    order: models.map(({ id: key }) => (key === id ? neighbor : key === neighbor ? id : key)),
  };
}

export function removeCustom(pref: Preference, id: string) {
  const without = (keys: readonly string[] = []) => keys.filter((key) => key !== id);
  return {
    custom: without(pref.custom),
    hidden: without(pref.hidden),
    order: without(pref.order),
    favorites: without(pref.favorites),
    ...(pref.preferred === id && { preferred: "", preferredEffort: undefined }),
  };
}
