import { useMessages } from "../i18n/runtime.ts";
import { useSyncExternalStore } from "react";
import { commandIds, type CommandId } from "./commands.ts";
import {
  ariaKeyshortcuts,
  parseShortcut,
  parseWhen,
  resolveRules,
  shortcutParts,
  type Binding,
  type Overrides,
  type ResolvedRule,
} from "./rules.ts";

export const isMac = navigator.platform.startsWith("Mac");
const storageKey = "keybindings-v1";
const listeners = new Set<() => void>();

function decodeBinding(input: unknown): Binding | undefined {
  if (
    !input ||
    typeof input !== "object" ||
    !("key" in input) ||
    typeof input.key !== "string" ||
    !parseShortcut(input.key, isMac)
  )
    return undefined;
  if (!("when" in input)) return { key: input.key };
  if (typeof input.when !== "string" || !parseWhen(input.when)) return undefined;
  return { key: input.key, when: input.when };
}

export function readOverrides(raw: string | null): Overrides {
  if (!raw) return {};
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!input || typeof input !== "object") return {};
  const overrides: Overrides = {};
  for (const command of commandIds) {
    const entries: unknown = Reflect.get(input, command);
    if (!Array.isArray(entries)) continue;
    const bindings = entries.map(decodeBinding).filter((binding) => binding !== undefined);
    if (!entries.length || bindings.length) overrides[command] = bindings;
  }
  return overrides;
}

function loadOverrides() {
  try {
    return readOverrides(localStorage.getItem(storageKey));
  } catch {
    return {};
  }
}

let overrides: Overrides = loadOverrides();
let rules: readonly ResolvedRule[] = resolveRules(overrides, isMac);
let saveError = false;
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const getKeybindingRules = () => rules;
export const useKeybindingRules = () => useSyncExternalStore(subscribe, getKeybindingRules);
export const useOverrides = () => useSyncExternalStore(subscribe, () => overrides);
export const useKeybindingsSaveError = () => useSyncExternalStore(subscribe, () => saveError);

function save(next: Overrides) {
  overrides = next;
  rules = resolveRules(next, isMac);
  try {
    localStorage.setItem(storageKey, JSON.stringify(next));
    saveError = false;
  } catch {
    saveError = true;
  }
  for (const listener of listeners) listener();
}
export function setBindings(command: CommandId, bindings: readonly Binding[] | undefined) {
  const next = { ...overrides };
  if (bindings === undefined) delete next[command];
  else next[command] = bindings;
  save(next);
}
export function resetAllBindings() {
  save({});
}

export function useShortcut(command: CommandId) {
  return useKeybindingRules().find((rule) => rule.command === command)?.shortcut;
}

export function useShortcutLabels() {
  const t = useMessages().commands;
  const snapshot = useKeybindingRules();
  return (command: CommandId) => {
    const bindings = snapshot.filter((rule) => rule.command === command);
    const first = bindings[0]?.shortcut;
    const parts = first ? shortcutParts(first, isMac, t.keys) : undefined;
    return {
      kbd: parts?.join(" "),
      title: (label: string) => (parts ? label + " (" + parts.join("+") + ")" : label),
      aria: bindings.map((rule) => ariaKeyshortcuts(rule.shortcut)).join(" ") || undefined,
    };
  };
}
