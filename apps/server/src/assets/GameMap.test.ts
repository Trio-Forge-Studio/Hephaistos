import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { readGameMap } from "./GameMap.ts";

const empty = { systems: [], dependencies: [], incomplete: false };

async function fixture() {
  const folder = await mkdtemp(join(await realpath(tmpdir()), "hephaistos-systems-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true, maxRetries: 3 }));
  const write = async (path: string, text: string) => {
    const file = join(folder, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  };
  return { folder, write };
}

it("merges declarations and edges across TypeScript and Luau and retains their source locations", async () => {
  const { folder, write } = await fixture();
  await write(
    "src/client/hud.tsx",
    "\uFEFF// @game-system hud Counter HUD\r\n\r\n// @game-depends hud -> inventory\r\nexport {};\r\n// @game-system ignored\r\n",
  );
  await write(
    "src/shared/hud.lua",
    "--!strict\n-- @game-system hud Duplicate name\n-- @game-depends hud -> inventory\nreturn {}\n",
  );
  await write("src/server/inventory.luau", "-- @game-system inventory\nreturn {}\n");
  await write("src/notes.md", "// @game-system ignored\n");
  await write("out/copy.luau", "-- @game-system ignored\n");

  const result = await readGameMap(folder);
  expect(result).toEqual({
    systems: [
      {
        id: "hud",
        name: "Counter HUD",
        sources: [
          { path: "src/client/hud.tsx", line: 1 },
          { path: "src/shared/hud.lua", line: 2 },
        ],
      },
      {
        id: "inventory",
        name: "inventory",
        sources: [{ path: "src/server/inventory.luau", line: 1 }],
      },
    ],
    dependencies: [
      {
        from: "hud",
        to: "inventory",
        sources: [
          { path: "src/client/hud.tsx", line: 3 },
          { path: "src/shared/hud.lua", line: 3 },
        ],
      },
    ],
    incomplete: false,
  });
});

it("re-reads each checkout and keeps edges whose source or destination is missing", async () => {
  const { folder, write } = await fixture();
  expect(await readGameMap(folder)).toEqual(empty);
  await write("src/game.ts", "// @game-system hud HUD\n");
  await write("thread/src/game.ts", "// @game-depends hud -> inventory\n");
  const thread = join(folder, "thread");
  expect(await readGameMap(thread)).toEqual({
    ...empty,
    dependencies: [{ from: "hud", to: "inventory", sources: [{ path: "src/game.ts", line: 1 }] }],
  });
  await write("thread/src/game.ts", "export {};\n// @game-system ignored\n");
  expect(await readGameMap(thread)).toEqual(empty);
  expect((await readGameMap(folder)).systems.map(({ id }) => id)).toEqual(["hud"]);
});

it("ignores linked trees, dependency folders and tag-shaped strings", async () => {
  const { folder, write } = await fixture();
  await write("src/main.ts", "const sample = `\n// @game-system ignored\n`;\n");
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
  expect(result.systems.map(({ id }) => id)).toEqual(["small"]);
  expect(result.incomplete).toBe(true);

  const dense = join(folder, "dense");
  await write("dense/src/tags.ts", "// @game-system same\n".repeat(513));
  const capped = await readGameMap(dense);
  expect(capped.systems[0]?.sources).toHaveLength(512);
  expect(capped.incomplete).toBe(true);
});
