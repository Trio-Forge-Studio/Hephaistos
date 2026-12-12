import { Model, ModelId } from "@hephaistos/contracts";
import * as Schema from "effect/Schema";

export const Preference = Schema.Struct({
  enabled: Schema.Boolean,
  usage: Schema.Boolean,
  hidden: Schema.Array(ModelId),
  custom: Schema.Array(ModelId),
  models: Schema.Array(Model),
  preferred: Schema.String,
  displayName: Schema.optional(Schema.String),
  favorites: Schema.optional(Schema.Array(ModelId)),
  order: Schema.optional(Schema.Array(ModelId)),
});
export type Preference = typeof Preference.Type;
export const defaults: Preference = {
  enabled: true,
  usage: true,
  hidden: [],
  custom: [],
  models: [],
  preferred: "",
};

export function allModels(pref: Preference): Model[] {
  const models = new Map<string, Model>();
  for (const id of pref.custom) models.set(id, { id, name: id });
  for (const model of pref.models) models.set(model.id, model);
  const position = new Map(pref.order?.map((id, i) => [id, i]));
  const favorites = new Set(pref.favorites);
  return [...models.values()].toSorted(
    (a, b) =>
      Number(favorites.has(b.id)) - Number(favorites.has(a.id)) ||
      (position.get(a.id) ?? position.size) - (position.get(b.id) ?? position.size),
  );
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

export function moveModel(pref: Preference, id: string, direction: -1 | 1) {
  const favorite = (key: string) => pref.favorites?.includes(key) ?? false;
  const order = allModels(pref).map((m) => m.id);
  const group = order.filter((key) => !pref.hidden.includes(key) && favorite(key) === favorite(id));
  const index = group.indexOf(id);
  const neighbor = group[index + direction];
  if (index < 0 || !neighbor) return {};
  return { order: order.map((key) => (key === id ? neighbor : key === neighbor ? id : key)) };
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
