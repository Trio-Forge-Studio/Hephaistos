import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { list, parseReply } from "./Stories.ts";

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

it("accepts RUR empty tables, retains primitive controls and ignores unchanged frames", () => {
  const ready = parseReply(
    JSON.stringify({
      type: "ready",
      controls: [
        { kind: "boolean", path: ["Double"], value: true },
        { kind: "color", path: ["Tint"], value: [1, 0, 1] },
      ],
      delta: { nodes: {}, removed: {}, layers: [{ draw: [3] }] },
    }),
  );
  expect(ready.controls.map((c) => c.value)).toEqual([true]);
  expect(ready.scene).toEqual({ nodes: [], removed: [], layers: [{ draw: [3] }] });
  expect(parseReply('{"type":"frame","unchanged":true}').scene).toBeNull();
});

it("reports mount and input failures instead of showing an empty canvas", () => {
  expect(() =>
    parseReply(
      '{"type":"ready","delta":{"header":{"failure":"Hud module missing"},"nodes":{},"removed":{}}}',
    ),
  ).toThrow("Hud module missing");
  expect(() => parseReply('{"type":"error","message":"Unknown control"}')).toThrow(
    "Unknown control",
  );
});
