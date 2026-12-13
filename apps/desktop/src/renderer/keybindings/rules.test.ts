import { assert, it } from "@effect/vitest";
import type { ShortcutContext } from "./commands.ts";
import {
  ariaKeyshortcuts,
  evaluateWhen,
  matchCommand,
  parseShortcut,
  parseWhen,
  printShortcut,
  printWhen,
  resolveRules,
  shortcutFromEvent,
  shortcutParts,
} from "./rules.ts";

function event(text: string) {
  const key = parseShortcut(text, false);
  assert.isNotNull(key);
  return {
    key: key.key,
    ctrlKey: key.ctrl,
    metaKey: key.meta,
    shiftKey: key.shift,
    altKey: key.alt,
  };
}

it("round trips modifiers, aliases and literal plus keys", () => {
  for (const [text, mac, canonical] of [
    ["mod+Shift+U", false, "ctrl+shift+u"],
    ["mod+k", true, "meta+k"],
    ["control+option+cmd+esc", true, "ctrl+alt+meta+escape"],
    ["space", false, "space"],
    ["+", false, "+"],
    ["Ctrl++", false, "ctrl++"],
  ] as const) {
    const shortcut = parseShortcut(text, mac);
    assert.isNotNull(shortcut);
    assert.equal(printShortcut(shortcut), canonical);
    assert.deepEqual(parseShortcut(canonical, mac), shortcut);
  }
  for (const bad of ["", "ctrl", "ctrl+", "a+b", "ctrl++x", "a b", "ctrl+++"])
    assert.isNull(parseShortcut(bad, false));
});

it("prints readable key names and ARIA chords", () => {
  for (const [text, aria] of [
    ["ctrl+,", "Control+,"],
    ["ctrl+shift+u", "Control+Shift+U"],
    ["ctrl+p", "Control+P"],
    ["meta+k", "Meta+K"],
    ["space", "Space"],
    ["arrowup", "ArrowUp"],
    ["esc", "Escape"],
  ] as const) {
    const shortcut = parseShortcut(text, false);
    assert.isNotNull(shortcut);
    assert.equal(ariaKeyshortcuts(shortcut), aria);
  }
  const all = parseShortcut("ctrl+alt+shift+meta+arrowup", true);
  assert.isNotNull(all);
  assert.deepEqual(shortcutParts(all, true), ["⌃", "⌥", "⇧", "⌘", "Up"]);
});

it("preserves condition precedence and treats missing context as false", () => {
  const node = parseWhen("!(a || b) && true || unknown && !false");
  assert.isNotNull(node);
  assert.equal(printWhen(node), "!(a || b) && true || unknown && !false");
  assert.deepEqual(parseWhen(printWhen(node)), node);
  assert.isTrue(evaluateWhen(node, {}));
  assert.isFalse(evaluateWhen(node, { a: true, true: false, false: true }));
  for (const bad of [
    "",
    "a b",
    "!",
    "a & b",
    "(a",
    "a)",
    "a ||",
    "!".repeat(100) + "a",
    "a && ".repeat(100) + "a",
  ])
    assert.isNull(parseWhen(bad));
});

const defaults = resolveRules({}, false);
const project = { projectOpen: true };
const dialog = { ...project, dialogOpen: true };
for (const [chord, context, expected] of [
  ["ctrl+k", {}, "commandPalette.toggle"],
  ["ctrl+k", { ...dialog, paletteOpen: true }, "commandPalette.toggle"],
  ["ctrl+,", {}, "settings.open"],
  ["ctrl+shift+u", {}, "usage.open"],
  ["ctrl+p", {}, "projects.switch"],
  ["ctrl+n", {}, "project.new"],
  ["ctrl+w", project, "tab.close"],
  ["ctrl+tab", project, "tab.next"],
  ["ctrl+shift+tab", project, "tab.previous"],
  ["ctrl+w", {}, null],
  ["ctrl+tab", {}, null],
  ["ctrl+shift+tab", {}, null],
  ["ctrl+shift+p", {}, null],
  ["ctrl+alt+k", {}, null],
  ["ctrl+shift+k", {}, null],
  ["meta+k", {}, null],
] as const) {
  it(chord + " in " + JSON.stringify(context) + " resolves to " + expected, () => {
    const read = (): ShortcutContext => context;
    assert.equal(matchCommand(event(chord), defaults, read, false), expected);
    assert.isNull(matchCommand(event(chord), defaults, () => dialog, false));
  });
}

it("reads context once for competing rules and lets custom bindings replace defaults", () => {
  const rules = resolveRules(
    {
      "settings.open": [
        { key: "ctrl+p", when: "projectOpen" },
        { key: "ctrl+" },
        { key: "x", when: "!" },
      ],
      "project.new": [],
    },
    false,
  );
  let reads = 0;
  const read = () => {
    reads++;
    return {};
  };
  for (const text of ["ctrl+,", "ctrl+n", "x"])
    assert.isNull(matchCommand(event(text), rules, read, false));
  assert.equal(reads, 0);
  assert.equal(matchCommand(event("ctrl+p"), rules, read, false), "projects.switch");
  assert.equal(reads, 1);
  assert.equal(
    matchCommand(event("ctrl+p"), rules, () => project, false),
    "settings.open",
  );
});

it("prefers an AZERTY comma to a later physical M and records literal modifiers", () => {
  const comma = { ...event("ctrl+,"), code: "KeyM" };
  const rules = resolveRules({ "view.map": [{ key: "ctrl+m" }] }, false);
  assert.equal(
    matchCommand(comma, rules, () => ({}), false),
    "settings.open",
  );
  assert.deepEqual(shortcutFromEvent(comma, true), parseShortcut("ctrl+,", true));
  assert.isNull(shortcutFromEvent({ ...comma, key: "Control", code: "ControlLeft" }, false));
});
