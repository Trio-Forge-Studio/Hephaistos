import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { readWorkspaceValue } from "../workspaceStorage.ts";

export const IndicatorLook = Schema.Literals(["dashes", "dots"]);
export type IndicatorLook = typeof IndicatorLook.Type;
export const IndicatorPosition = Schema.Literals(["island", "composer"]);
export type IndicatorPosition = typeof IndicatorPosition.Type;

export const VoicePreferences = Schema.Struct({
  look: IndicatorLook,
  position: IndicatorPosition,
  cleanup: Schema.Boolean,
});
export type VoicePreferences = typeof VoicePreferences.Type;

const key = "voice-preferences-v1";
export const defaultVoicePreferences: VoicePreferences = {
  look: "dashes",
  position: "island",
  cleanup: false,
};

let preferences: VoicePreferences =
  readWorkspaceValue(key, VoicePreferences) ?? defaultVoicePreferences;
const listeners = new Set<() => void>();

export function voicePreferences() {
  return preferences;
}

export const voicePreferencesAtom = Atom.make((get) => {
  const update = () => get.setSelf(preferences);
  listeners.add(update);
  get.addFinalizer(() => listeners.delete(update));
  return preferences;
});

export function setVoicePreferences(patch: Partial<VoicePreferences>) {
  preferences = { ...preferences, ...patch };
  window.localStorage.setItem(key, JSON.stringify(preferences));
  for (const listener of listeners) listener();
}
