import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { readGameMap } from "./GameMap.ts";

const empty = { features: [], links: [], incomplete: false };

async function fixture() {
  const folder = await mkdtemp(join(await realpath(tmpdir()), "hephaistos-map-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true, maxRetries: 3 }));
  const write = async (path: string, text: string) => {
    const file = join(folder, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  };
  return { folder, write };
}

it("reads feature headers across TypeScript and Luau and returns only creator-facing fields", async () => {
  const { folder, write } = await fixture();
  await write(
    "src/client/hud.tsx",
    "\uFEFF// @game-feature hud Interface | Score display | Show the total.\r\n\r\n// @game-depends hud -> inventory\r\nexport {};\r\n// @game-system ignored\r\n",
  );
  await write(
    "src/shared/hud.lua",
    "--!strict\n-- @game-feature hud Interface | Duplicate | Same feature.\n-- @game-depends hud -> inventory\nreturn {}\n",
  );
  await write(
    "src/server/inventory.luau",
    "-- @game-feature inventory Player items | Backpack | Carry items.\nreturn {}\n",
  );
  await write("src/notes.md", "// @game-system ignored\n");
  await write("out/copy.luau", "-- @game-system ignored\n");

  expect(await readGameMap(folder)).toEqual({
    features: [
      { id: "hud", name: "Score display", group: "Interface", description: "Show the total." },
      { id: "inventory", name: "Backpack", group: "Player items", description: "Carry items." },
    ],
    links: [{ from: "hud", to: "inventory" }],
    incomplete: false,
  });
});

it("combines legacy systems into features and redirects their links", async () => {
  const { folder, write } = await fixture();
  await write(
    "src/game.ts",
    [
      "// @game-system counter-client Counter client",
      "// @game-system counter-service CounterService",
      "// @game-system counter-network Counter networking",
      "// @game-system counter-hud CounterHUDController",
      "// @game-system player-saves src/server/saves.ts",
      "// @game-system double-jump",
      "// @game-system coins GoldCoinManager",
      "// @game-depends counter-client -> counter-network",
      "// @game-depends counter-client -> counter-hud",
      "// @game-depends counter-service -> counter-hud",
      "// @game-depends counter-service -> player-saves",
    ].join("\n"),
  );
  expect(await readGameMap(folder)).toEqual({
    features: [
      { id: "counter-client", name: "Counter", group: "Gameplay", description: "" },
      { id: "counter-hud", name: "Counter display", group: "Interface", description: "" },
      { id: "player-saves", name: "Player saves", group: "Progression", description: "" },
      { id: "double-jump", name: "Double jump", group: "Gameplay", description: "" },
      { id: "coins", name: "Gold coin", group: "Economy", description: "" },
    ],
    links: [
      { from: "counter-client", to: "counter-hud" },
      { from: "counter-client", to: "player-saves" },
    ],
    incomplete: false,
  });
});

it("prefers explicit features to legacy names and IDs across a partial migration", async () => {
  const { folder, write } = await fixture();
  await write(
    "src/client.ts",
    [
      "// @game-system client DailyQuestController",
      "// @game-system quest DailyQuestService",
      "// @game-system shop ShopService",
      "// @game-depends shop -> client",
    ].join("\n"),
  );
  await write(
    "src/server.ts",
    [
      "// @game-feature quest Challenges | Daily tasks | Complete one task a day.",
      "// @game-feature shop Economy | Market | Spend coins.",
    ].join("\n"),
  );
  expect(await readGameMap(folder)).toEqual({
    features: [
      {
        id: "quest",
        name: "Daily tasks",
        group: "Challenges",
        description: "Complete one task a day.",
      },
      { id: "shop", name: "Market", group: "Economy", description: "Spend coins." },
    ],
    links: [{ from: "shop", to: "quest" }],
    incomplete: false,
  });
});

it("ignores malformed and oversized tags", async () => {
  const { folder, write } = await fixture();
  await write(
    "src/game.ts",
    [
      "// @game-feature invalid Game | | Missing name",
      "// @game-feature invalid Game | Missing description",
      "// @game-feature invalid | Missing group | Description",
      "// @game-feature invalid Game | Name | Description | Extra",
      "// @game-feature " + "a".repeat(65) + " Game | Name | Description",
      "// @game-feature invalid Game | Name | " + "a".repeat(240),
    ].join("\n"),
  );
  expect(await readGameMap(folder)).toEqual(empty);
});

it("maps the actual starter into connected, described features", async () => {
  const map = await readGameMap(
    join(import.meta.dirname, "../../../../packages/game-template/template"),
  );
  expect(map.incomplete).toBe(false);
  expect(map.features.map(({ name }) => name).toSorted()).toEqual([
    "Animated numbers",
    "Duplicate protection",
    "Points per tap",
    "Purchase rewards",
    "Saved progress",
    "Score display",
    "Starting score",
    "Tap to count",
  ]);
  expect(new Set(map.features.map(({ group }) => group))).toEqual(
    new Set(["Gameplay", "Interface", "Progression", "Economy"]),
  );
  for (const feature of map.features) {
    expect(feature.description).toBeTruthy();
    expect(map.links.some(({ from, to }) => from === feature.id || to === feature.id)).toBe(true);
  }
});

it("re-reads each checkout and flags unresolved links without creating features", async () => {
  const { folder, write } = await fixture();
  expect(await readGameMap(folder)).toEqual(empty);
  await write("src/game.ts", "// @game-system hud HUD\n");
  await write("thread/src/game.ts", "// @game-depends hud -> inventory\n");
  const thread = join(folder, "thread");
  expect(await readGameMap(thread)).toEqual({ ...empty, incomplete: true });
  await write("thread/src/game.ts", "export {};\n// @game-system ignored\n");
  expect(await readGameMap(thread)).toEqual(empty);
  expect((await readGameMap(folder)).features.map(({ id }) => id)).toEqual(["hud"]);
});
it("ignores linked trees, dependency folders and tag-shaped strings", async () => {
  const { folder, write } = await fixture();
  await write("src/main.ts", "const sample = `\n// @game-system ignored\n`;\n");
  await write("src/comment.ts", "// example\r// @game-system ignored");
  await write("src/main.luau", "--[=[\n-- @game-system ignored\n]=]\nreturn {}\n");
  await write("src/node_modules/dependency.ts", "// @game-system ignored\n");
  await write("outside/main.ts", "// @game-system external\n");
  await symlink(join(folder, "outside"), join(folder, "src", "linked"), "junction");
  const linkedRoot = join(folder, "linked-root");
  await mkdir(linkedRoot);
  await symlink(join(folder, "outside"), join(linkedRoot, "src"), "junction");
  expect(await readGameMap(folder)).toEqual(empty);
  expect(await readGameMap(linkedRoot)).toEqual(empty);
});

it("bounds file reads and annotation output and reports incomplete results", async () => {
  const { folder, write } = await fixture();
  await write("src/large.ts", "// @game-system large\n" + " ".repeat(256 * 1024));
  await write("src/small.ts", "// @game-system small\n");
  const result = await readGameMap(folder);
  expect(result.features.map(({ id }) => id)).toEqual(["small"]);
  expect(result.incomplete).toBe(true);

  const dense = join(folder, "dense");
  await write(
    "dense/src/tags.ts",
    Array.from(
      { length: 513 },
      (_, i) => "// @game-feature f" + i + " Gameplay | Feature | Description",
    ).join("\n"),
  );
  const capped = await readGameMap(dense);
  expect(capped.features).toHaveLength(512);
  expect(capped.incomplete).toBe(true);
});
