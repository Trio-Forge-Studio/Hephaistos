import { assert, it } from "@effect/vitest";
import { ProjectId } from "@hephaistos/contracts";
import { closeTab, openTab, restoreTabs } from "./projectTabs.ts";

const a = ProjectId.make("a");
const b = ProjectId.make("b");
const c = ProjectId.make("c");
const games = [a, b, c].map((id) => ({
  id,
  name: "Game",
  folder: id,
  icon: { kind: "automatic" as const },
  defaultModel: null,
  defaultProvider: null,
  defaultEffort: null,
  createdAt: "",
}));

it("opens once per project and restores tab order and selection", () => {
  const tabs = openTab(openTab(openTab(restoreTabs(games, null), c), b), c);
  assert.deepStrictEqual(tabs, { open: [a, c, b], active: c });
  assert.deepStrictEqual(restoreTabs(games, JSON.stringify(tabs)), tabs);
});

it("keeps the active tab or selects its right then left neighbor", () => {
  const tabs = { open: [a, b, c], active: b };
  assert.deepStrictEqual(closeTab(tabs, a), { open: [b, c], active: b });
  const right = closeTab(tabs, b);
  assert.strictEqual(right.active, c);
  const left = closeTab(right, c);
  assert.strictEqual(left.active, a);
  const empty = closeTab(left, a);
  assert.deepStrictEqual(restoreTabs(games, JSON.stringify(empty)), { open: [], active: null });
  assert.deepStrictEqual(openTab(empty, b), { open: [b], active: b });
});

it("recovers from invalid storage, duplicate tabs and missing projects", () => {
  assert.deepStrictEqual(restoreTabs(games, "{"), { open: [a], active: a });
  assert.deepStrictEqual(
    restoreTabs(games.slice(1), JSON.stringify({ open: [a, c, c], active: a })),
    { open: [c], active: c },
  );
});
