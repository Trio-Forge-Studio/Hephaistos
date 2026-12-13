import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { list } from "./Stories.ts";

it("discovers uncompiled and compiled stories once, excluding dependencies", async () => {
  const folder = await mkdtemp(join(tmpdir(), "hephaistos-stories-"));
  try {
    await Promise.all(
      ["src", "out", "tests", "node_modules", ".git"].map((dir) => mkdir(join(folder, dir))),
    );
    await Promise.all(
      [
        "src/Counter.story.tsx",
        "src/Button.story.ts",
        "src/Control.ts",
        "tests/Hud.story.luau",
        "tests/Legacy.story.lua",
        "out/Button.story.luau",
        "node_modules/Foreign.story.luau",
        ".git/Hidden.story.luau",
      ].map((path) => writeFile(join(folder, path), "")),
    );
    expect(await Effect.runPromise(list(folder))).toEqual([
      "src/Button.story.ts",
      "src/Counter.story.tsx",
      "tests/Hud.story.luau",
      "tests/Legacy.story.lua",
    ]);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
