import { availableModels, Model, ModelAccess, ModelId, TextModel } from "@hephaistos/contracts";
import * as Schema from "effect/Schema";

export const Preference = Schema.Struct({
  ...ModelAccess.fields,
  usage: Schema.Boolean,
  models: Schema.Array(Model),
  preferred: Schema.String,
  displayName: Schema.optional(Schema.String),
  favorites: Schema.optional(Schema.Array(ModelId)),
  order: Schema.optional(Schema.Array(ModelId)),
});
export type Preference = typeof Preference.Type;
export const ProviderSettings = Schema.Struct({
  codex: Preference,
  claude: Preference,
  textModel: Schema.optional(TextModel),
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
  const choice = settings.textModel;
  if (!choice) return undefined;
  const pref = settings[choice.provider];
  return pref.enabled && visibleModels(pref).some(({ id }) => id === choice.model)
    ? choice
    : undefined;
}

export function threadModel(
  options: readonly Model[],
  preferred: string,
  initial: string | null,
  chosen?: string,
) {
  if (chosen === "") return "";
  return [chosen, initial, preferred].find((id) => options.some((m) => m.id === id)) ?? "";
}

export function visibility(pref: Preference, ids: readonly string[], visible: boolean) {
  const hidden = new Set(pref.hidden);
  for (const id of ids) {
    if (visible) hidden.delete(id);
    else hidden.add(id);
  }
  return { hidden: [...hidden], preferred: hidden.has(pref.preferred) ? "" : pref.preferred };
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
    { label: "Favorites", rows: pinned },
    { label: pinned.length ? "All models" : "", rows: regular },
    { label: "Hidden from picker", rows: excluded },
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
    preferred: pref.preferred === id ? "" : pref.preferred,
  };
}
