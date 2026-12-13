import { expect, it } from "vitest";
import * as Schema from "effect/Schema";
import {
  Preference,
  ProviderSettings,
  availableTextModel,
  allModels,
  visibleModels,
  threadModel,
  defaults,
  modelGroups,
  moveModel,
  removeCustom,
  toggleFavorite,
  visibility,
} from "./modelPreferences.ts";

const pref = {
  ...defaults,
  models: ["a", "b", "c", "d"].map((id) => ({
    id,
    name: id,
    efforts: ["low", "medium", "high"] as const,
  })),
  preferred: "a",
};
const visible = (p: Preference) =>
  allModels(p)
    .map((m) => m.id)
    .filter((id) => !p.hidden.includes(id));

it("reads older provider preferences and preserves an explicit restart opt-out", () => {
  const decode = Schema.decodeUnknownSync(Schema.fromJsonString(ProviderSettings));
  const legacy = decode(JSON.stringify({ codex: pref, claude: defaults }));
  expect(legacy.continueAfterRestart).toBeUndefined();
  expect(
    decode(JSON.stringify({ ...legacy, continueAfterRestart: false })).continueAfterRestart,
  ).toBe(false);
});

it("keeps the text model separate from provider defaults and ignores unavailable choices", () => {
  const settings = Schema.decodeSync(ProviderSettings)({ codex: pref, claude: defaults });
  expect(availableTextModel(settings)).toBeUndefined();
  const textModel = { provider: "claude", model: "custom", effort: "low" } as const;
  const claude = { ...defaults, custom: ["custom"] };
  const selected = { ...settings, claude, textModel };
  expect(availableTextModel(selected)).toEqual({ provider: "claude", model: "custom" });
  expect(
    availableTextModel({ ...selected, claude: { ...claude, enabled: false } }),
  ).toBeUndefined();
  expect(
    availableTextModel({ ...selected, claude: { ...claude, hidden: ["custom"] } }),
  ).toBeUndefined();
  expect(availableTextModel({ ...selected, claude: defaults })).toBeUndefined();
});

it("retains existing provider settings and places favorites first", () => {
  const original = Schema.decodeSync(Preference)({ ...pref, hidden: ["c"] });
  const pinned = { ...original, ...toggleFavorite(original, "c") };
  expect(visible(pinned)).toEqual(["c", "a", "b", "d"]);
  expect(visible({ ...pinned, ...toggleFavorite(pinned, "c") })).toEqual(["a", "b", "c", "d"]);
});
it("moves within a group, skipping hidden models, and appends newly discovered models", () => {
  const p = { ...pref, hidden: ["b"], favorites: ["d"] };
  const models = allModels(p);
  const [, regular] = modelGroups(models, p.hidden, p.favorites);
  const moved = { ...p, ...moveModel(models, regular.rows, 1, -1) };
  expect(visible(moved)).toEqual(["d", "c", "a"]);
  expect(moveModel(models, regular.rows, 0, -1)).toEqual({});
  expect(visible({ ...moved, models: [...p.models, { id: "e", name: "e" }] })).toEqual([
    "d",
    "c",
    "a",
    "e",
  ]);
});
it("keeps toggled rows in place until the groups refresh", () => {
  const initial = { ...pref, hidden: ["a", "c"] };
  const next = { ...initial, ...visibility(initial, ["a"], true) };
  const models = allModels(next);
  const held = modelGroups(models, initial.hidden);
  expect(visible(next)).toEqual(["a", "b", "d"]);
  expect(held[2].rows.map((m) => m.id)).toEqual(["a", "c"]);
  expect(modelGroups(models, next.hidden)[2].rows.map((m) => m.id)).toEqual(["c"]);
  expect(moveModel(models, held[2].rows, 0, 1).order).toEqual(["c", "b", "a", "d"]);
});
it("clears a hidden default and cleans up custom model metadata", () => {
  const p = {
    ...pref,
    preferredEffort: "high" as const,
    custom: ["custom"],
    order: ["custom", "a"],
    favorites: ["custom"],
  };
  const disabled = { ...p, ...visibility(p, visible(p), false) };
  expect(visible(disabled)).toEqual([]);
  expect(disabled.preferred).toBe("");
  expect(disabled.preferredEffort).toBeUndefined();
  expect(removeCustom(disabled, "custom")).toEqual({
    custom: [],
    favorites: [],
    hidden: ["a", "b", "c", "d"],
    order: ["a"],
  });
});

it("keeps effort with its model when overriding or falling back to provider defaults", () => {
  const provider = { ...pref, preferredEffort: "low" as const, hidden: ["c"] };
  const models = visibleModels(provider);
  const project = { model: "b", effort: "high" as const };
  expect(threadModel(models, provider, project, {})).toEqual({ model: "b", effort: "high" });
  expect(threadModel(models, provider, project, { model: "b" })).toEqual({
    model: "b",
    effort: "medium",
  });
  expect(threadModel(models, provider, project, { model: "" }).model).toBe("");
  expect(threadModel(models, provider, project, { model: "missing" }).model).toBe("missing");
  expect(threadModel(models, provider, { ...project, model: "c" }, {})).toEqual({
    model: "a",
    effort: "low",
  });
  expect(threadModel(models, provider, { model: "a" }, {}).effort).toBe("medium");
  expect(threadModel([], provider, project, {})).toEqual({ model: "", effort: undefined });
});

it("names the provider's default model when nothing else picks one", () => {
  const unset = { ...pref, preferred: "" };
  const models = visibleModels(unset);
  expect(threadModel(models, unset, undefined, {}).model).toBe("a");
  const flagged = [...models, { id: "e", name: "e", default: true }];
  expect(threadModel(flagged, unset, undefined, {}).model).toBe("e");
});

it("preserves supported effort, replaces stale effort and omits unsupported levels", () => {
  const astra = {
    id: "astra",
    name: "Astra",
    efforts: ["low", "high", "persistent"],
    defaultEffort: "high",
  } as const;
  const sol = {
    id: "sol",
    name: "Sol",
    efforts: ["medium", "ultra"],
    defaultEffort: "ultra",
  } as const;
  const codex = { ...defaults, models: [astra, sol], custom: ["custom"] };
  const saved = { provider: "codex", model: "astra", effort: "persistent" } as const;
  const models = visibleModels(codex);
  expect(threadModel(models, codex, undefined, saved).effort).toBe("persistent");
  expect(threadModel(models, codex, { ...saved, model: "sol" }, {}).effort).toBe("ultra");
  expect(
    threadModel(models, codex, undefined, { ...saved, model: "custom" }).effort,
  ).toBeUndefined();
  expect(
    availableTextModel({ claude: defaults, codex, textModel: { ...saved, model: "sol" } })?.effort,
  ).toBe("ultra");
  expect(
    Schema.decodeSync(ProviderSettings)({ claude: defaults, codex, textModel: saved }).textModel,
  ).toEqual(saved);
});
