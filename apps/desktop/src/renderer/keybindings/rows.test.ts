import { assert, it } from "@effect/vitest";
import { commandIds } from "./commands.ts";
import { buildRows, editBindings, groupRows } from "./rows.ts";
import { parseShortcut, parseWhen } from "./rules.ts";

const palette = "commandPalette.toggle";
function assignment(key: string, expression = "") {
  const shortcut = parseShortcut(key, false);
  assert.isNotNull(shortcut);
  const when = expression ? parseWhen(expression) : undefined;
  assert.isNotNull(when);
  return { shortcut, when };
}
it("lists every command in registry order, including unassigned commands", () => {
  const rows = buildRows({}, false);
  assert.deepEqual(
    rows.map((row) => row.command),
    commandIds,
  );
  assert.deepEqual(
    [...groupRows(rows, "", false).keys()],
    ["Navigation", "Projects", "Tabs", "Views"],
  );
  assert.equal(rows.find((row) => row.command === "view.map")?.binding, undefined);
  assert.isFalse(rows.some((row) => row.custom));
});
it("keeps siblings, canonicalizes text and drops overrides on returning to defaults", () => {
  const bindings = editBindings(
    {},
    palette,
    { type: "append", value: assignment("Shift+Ctrl+J", "(projectOpen&& !dialogOpen)") },
    false,
  );
  assert.deepEqual(bindings, [
    { key: "ctrl+k", when: "paletteOpen || !dialogOpen" },
    { key: "ctrl+shift+j", when: "projectOpen && !dialogOpen" },
  ]);
  assert.isDefined(bindings);
  const overrides = { [palette]: bindings };
  assert.deepEqual(
    buildRows(overrides, false)
      .slice(0, 2)
      .map((row) => [row.index, row.custom]),
    [
      [0, false],
      [1, true],
    ],
  );
  assert.isUndefined(editBindings(overrides, palette, { type: "remove", index: 1 }, false));
  assert.deepEqual(editBindings({}, palette, { type: "remove", index: 0 }, false), []);
  assert.deepEqual(
    editBindings({ [palette]: [] }, palette, { type: "append", value: assignment("F1") }, false),
    [{ key: "f1" }],
  );
  assert.isUndefined(
    editBindings(
      {},
      palette,
      { type: "replace", index: 0, value: assignment("ctrl+k", "paletteOpen||!dialogOpen") },
      false,
    ),
  );
});
it("warns once per other command only for matching or unrestricted conditions", () => {
  const key = "ctrl+k";
  const rows = buildRows(
    {
      [palette]: [
        { key, when: "a" },
        { key, when: "false" },
      ],
      "view.map": [
        { key, when: "(a)" },
        { key, when: "true" },
      ],
      "settings.open": [{ key }],
      "tab.next": [{ key, when: "b" }],
    },
    false,
  );
  assert.deepEqual(rows[0]?.conflicts, ["Settings: Open", "View: Map"]);
  assert.deepEqual(rows[1]?.conflicts, []);
  assert.deepEqual(rows.find((row) => row.command === "tab.next")?.conflicts, [
    "Settings: Open",
    "View: Map",
  ]);
});
it("searches labels, ids, key caps, conditions and custom bindings", () => {
  const rows = buildRows({ "view.map": [{ key: "ctrl+shift+m", when: "isMac" }] }, false);
  for (const query of ["VIEW: map", "view.map", "CTRL+Shift+M", "ismac", "CUSTOM"]) {
    assert.deepEqual(
      groupRows(rows, query, false)
        .get("Views")
        ?.map((row) => row.command),
      ["view.map"],
    );
  }
  assert.equal(groupRows(rows, "nonsense", false).size, 0);
});
it("keeps a filtered row visible until its When editor closes", () => {
  const rows = buildRows({ [palette]: [{ key: "ctrl+k", when: "projectOpen" }] }, false);
  assert.equal(
    groupRows(rows, "paletteOpen", false, { command: palette, index: 0 }).get("Navigation")?.length,
    1,
  );
  assert.equal(groupRows(rows, "paletteOpen", false).size, 0);
});
