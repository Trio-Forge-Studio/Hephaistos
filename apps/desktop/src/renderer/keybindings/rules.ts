// Adapted from t3code, Copyright (c) 2026 T3 Tools Inc. (MIT). See THIRD_PARTY_NOTICES.md.
import { commands as english } from "../i18n/en/commands.ts";
import { commands, commandIds, type CommandId, type ShortcutContext } from "./commands.ts";
import {
  duplicateSymbolLetterKey,
  eventKeys,
  shiftedBracketKey,
  shortcutKeyFromEvent,
  typedSymbol,
  type ShortcutEventLike,
  type ShortcutKeyboardLayoutMap,
} from "./matching.ts";

export interface Shortcut {
  readonly key: string;
  readonly ctrl: boolean;
  readonly meta: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
}
export type WhenNode =
  | { readonly type: "identifier"; readonly name: string }
  | { readonly type: "not"; readonly node: WhenNode }
  | { readonly type: "and"; readonly left: WhenNode; readonly right: WhenNode }
  | { readonly type: "or"; readonly left: WhenNode; readonly right: WhenNode };
export interface Binding {
  readonly key: string;
  readonly when?: string;
}
export type Overrides = Partial<Record<CommandId, readonly Binding[]>>;
export interface ResolvedRule {
  readonly command: CommandId;
  readonly shortcut: Shortcut;
  readonly when: WhenNode | undefined;
  readonly custom: boolean;
}

export function parseShortcut(text: string, isMac: boolean): Shortcut | null {
  const tokens = text
    .toLowerCase()
    .split("+")
    .map((token) => token.trim());
  if (tokens.at(-1) === "" && tokens.at(-2) === "") tokens.splice(-2, 2, "+");
  const modifiers = { ctrl: false, meta: false, shift: false, alt: false };
  let key: string | undefined;
  for (const token of tokens) {
    switch (token) {
      case "mod":
        modifiers[isMac ? "meta" : "ctrl"] = true;
        break;
      case "control":
      case "ctrl":
        modifiers.ctrl = true;
        break;
      case "cmd":
      case "meta":
        modifiers.meta = true;
        break;
      case "alt":
      case "option":
        modifiers.alt = true;
        break;
      case "shift":
        modifiers.shift = true;
        break;
      default:
        if (key || !token || /\s/.test(token)) return null;
        key = token === "space" ? " " : token === "esc" ? "escape" : token;
    }
  }
  return key ? { ...modifiers, key } : null;
}

const modifiers = ["ctrl", "alt", "shift", "meta"] as const;
export function printShortcut(shortcut: Shortcut): string {
  return [
    ...modifiers.filter((m) => shortcut[m]),
    shortcut.key === " " ? "space" : shortcut.key,
  ].join("+");
}
export const chordId = printShortcut;

export function parseWhen(text: string): WhenNode | null {
  const tokens = text.match(/[A-Za-z_][\w.-]*|&&|\|\||\S/g) ?? [];
  let index = 0;
  const take = (token: string) => {
    if (tokens[index] !== token) return false;
    index++;
    return true;
  };
  const maxDepth = 64;
  function unary(depth: number): WhenNode | null {
    if (depth > maxDepth) return null;
    if (take("!")) {
      const node = unary(depth + 1);
      return node ? { type: "not", node } : null;
    }
    if (take("(")) {
      const node = or(depth + 1);
      return take(")") ? node : null;
    }
    const name = tokens[index++];
    return name && /^[A-Za-z_]/.test(name) ? { type: "identifier", name } : null;
  }
  function and(depth: number): WhenNode | null {
    let left = unary(depth);
    while (left && take("&&")) {
      const right = unary(depth);
      if (!right) return null;
      left = { type: "and", left, right };
    }
    return left;
  }
  function or(depth: number): WhenNode | null {
    let left = and(depth);
    while (left && take("||")) {
      const right = and(depth);
      if (!right) return null;
      left = { type: "or", left, right };
    }
    return left;
  }
  const node = or(0);
  if (!node || index !== tokens.length) return null;
  function bounded(n: WhenNode, depth: number): boolean {
    if (depth > maxDepth) return false;
    if (n.type === "identifier") return true;
    if (n.type === "not") return bounded(n.node, depth + 1);
    return bounded(n.left, depth + 1) && bounded(n.right, depth + 1);
  }
  return bounded(node, 0) ? node : null;
}

export function printWhen(node: WhenNode | undefined): string {
  if (!node) return "";
  switch (node.type) {
    case "identifier":
      return node.name;
    case "not":
      return (
        "!" +
        (node.node.type === "and" || node.node.type === "or"
          ? "(" + printWhen(node.node) + ")"
          : printWhen(node.node))
      );
    case "and": {
      const part = (child: WhenNode) =>
        child.type === "or" ? "(" + printWhen(child) + ")" : printWhen(child);
      return part(node.left) + " && " + part(node.right);
    }
    default:
      return printWhen(node.left) + " || " + printWhen(node.right);
  }
}

export function evaluateWhen(
  node: WhenNode,
  context: Readonly<Record<string, boolean | undefined>>,
): boolean {
  switch (node.type) {
    case "identifier":
      return (
        node.name === "true" ||
        (node.name !== "false" && Object.hasOwn(context, node.name) && context[node.name] === true)
      );
    case "not":
      return !evaluateWhen(node.node, context);
    case "and":
      return evaluateWhen(node.left, context) && evaluateWhen(node.right, context);
    default:
      return evaluateWhen(node.left, context) || evaluateWhen(node.right, context);
  }
}

export function resolveRules(overrides: Overrides, isMac: boolean): ResolvedRule[] {
  const defaults: ResolvedRule[] = [];
  const customRules: ResolvedRule[] = [];
  for (const command of commandIds) {
    const custom = overrides[command] !== undefined;
    const bindings: readonly Binding[] = overrides[command] ?? commands[command].defaults;
    for (const binding of bindings) {
      const shortcut = parseShortcut(binding.key, isMac);
      const when = binding.when === undefined ? undefined : parseWhen(binding.when);
      if (shortcut && when !== null)
        (custom ? customRules : defaults).push({ command, shortcut, when, custom });
    }
  }
  return defaults.concat(customRules);
}

function fromKey(event: ShortcutEventLike, key: string): Shortcut {
  return {
    key,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    meta: event.metaKey,
    shift: event.shiftKey,
  };
}

export function matchCommand(
  event: ShortcutEventLike,
  rules: readonly ResolvedRule[],
  readContext: () => ShortcutContext,
  isMac: boolean,
  layoutMap?: ShortcutKeyboardLayoutMap,
): CommandId | null {
  const keys = eventKeys(event, isMac, layoutMap);
  const chords = new Set(Array.from(keys, (key) => chordId(fromKey(event, key))));
  const symbol = typedSymbol(event);
  const bracket = shiftedBracketKey(event);
  let context: ShortcutContext | undefined;
  let winner: CommandId | null = null;
  let best = -1;
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i];
    if (!rule || !chords.has(chordId(rule.shortcut))) continue;
    const rank = rule.shortcut.key === symbol ? 2 : rule.shortcut.key === bracket ? 1 : 0;
    if (rank <= best || (rule.when && !evaluateWhen(rule.when, (context ??= readContext()))))
      continue;
    winner = rule.command;
    best = rank;
    if (!symbol || rank === 2) break;
  }
  return winner;
}

const ariaNames = new Map(
  Object.entries({
    " ": "Space",
    arrowup: "ArrowUp",
    arrowdown: "ArrowDown",
    arrowleft: "ArrowLeft",
    arrowright: "ArrowRight",
    pageup: "PageUp",
    pagedown: "PageDown",
    backspace: "Backspace",
    capslock: "CapsLock",
    numlock: "NumLock",
    scrolllock: "ScrollLock",
    printscreen: "PrintScreen",
    contextmenu: "ContextMenu",
  }),
);
function keyName(key: string) {
  return ariaNames.get(key) ?? key.slice(0, 1).toUpperCase() + key.slice(1);
}
export function shortcutParts(
  shortcut: Shortcut,
  isMac: boolean,
  keys: typeof english.keys & Readonly<Record<string, string>> = english.keys,
): string[] {
  const labels = isMac
    ? { ctrl: "⌃", alt: "⌥", shift: "⇧", meta: "⌘" }
    : { ctrl: "Ctrl", alt: "Alt", shift: keys.Shift, meta: keys.Meta };
  const key = keyName(shortcut.key).replace(/^Arrow/, "");
  return [...modifiers.filter((m) => shortcut[m]).map((m) => labels[m]), keys[key] ?? key];
}
export function ariaKeyshortcuts(shortcut: Shortcut): string {
  return [
    ...modifiers.filter((m) => shortcut[m]).map((m) => (m === "ctrl" ? "Control" : keyName(m))),
    keyName(shortcut.key),
  ].join("+");
}

export function shortcutFromEvent(
  event: ShortcutEventLike,
  isMac: boolean,
  layoutMap?: ShortcutKeyboardLayoutMap,
): Shortcut | null {
  let key =
    duplicateSymbolLetterKey(event, layoutMap) ??
    shiftedBracketKey(event) ??
    typedSymbol(event) ??
    shortcutKeyFromEvent(event, isMac && event.altKey ? layoutMap : undefined);
  if (
    (key === "dead" || (/^\p{L}$/u.test(key) && !/\p{Script=Latin}/u.test(key))) &&
    (event.altKey || event.metaKey || event.ctrlKey) &&
    (isMac || !event.getModifierState?.("AltGraph"))
  )
    key = event.code?.match(/^Key([A-Z])$/)?.[1]?.toLowerCase() ?? key;
  if (
    !key ||
    [
      "ctrl",
      "option",
      "control",
      "shift",
      "meta",
      "alt",
      "altgraph",
      "dead",
      "unidentified",
    ].includes(key)
  )
    return null;
  return fromKey(event, key);
}
