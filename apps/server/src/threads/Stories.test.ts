import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, utimes, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { ProjectId, type Thread, ThreadId } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { expect, it } from "vitest";

import { list, Stories, studioContent } from "./Stories.ts";

async function studioVersions(folder: string) {
  const versions = join(folder, "Versions");
  const installs = { old: "version-1", player: "version-2", current: "version-3" };
  await Promise.all(
    Object.values(installs).map((name) =>
      mkdir(join(versions, name, "content/fonts"), { recursive: true }),
    ),
  );
  await Promise.all(
    [installs.old, installs.current].map((name) =>
      writeFile(join(versions, name, "RobloxStudioBeta.exe"), ""),
    ),
  );
  await utimes(join(versions, installs.old), 1, 1);
  await utimes(join(versions, installs.player), 3, 3);
  await utimes(join(versions, installs.current), 2, 2);
  return { versions, content: join(versions, installs.current, "content") };
}

it("reads fonts from the newest Studio install and ignores the player", async () => {
  const folder = await mkdtemp(join(tmpdir(), "hephaistos-studio-"));
  try {
    const { versions, content } = await studioVersions(folder);
    expect(await studioContent(versions)).toBe(content);
    expect(await studioContent(join(folder, "missing"))).toBeUndefined();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

it("serves the parts of a bundle only while the story stays open", async () => {
  const folder = await mkdtemp(join(tmpdir(), "hephaistos-stories-"));
  const previous = process.env.HEPHAISTOS_STUDIO_VERSIONS;
  try {
    const tool = join(folder, "rur");
    const worktree = join(folder, "game");
    await Promise.all(
      [join(tool, "tools/web"), join(worktree, "out"), join(worktree, "tests")].map((dir) =>
        mkdir(dir, { recursive: true }),
      ),
    );
    await Promise.all([
      writeFile(join(tool, process.platform === "linux" ? "rur-native" : "rur-native.exe"), ""),
      writeFile(
        join(tool, "tools/web/bundle.mjs"),
        `import { writeFileSync } from "node:fs";
import { join } from "node:path";
const value = (name) => process.argv[process.argv.indexOf(name) + 1];
writeFileSync(join(value("--out"), "bundle.json"), JSON.stringify({ story: value("--story") }));
writeFileSync(join(value("--out"), "bundle-summary.json"), "{}");`,
      ),
      writeFile(join(worktree, "tests/hud.story.luau"), ""),
    ]);
    process.env.HEPHAISTOS_STUDIO_VERSIONS = (await studioVersions(folder)).versions;
    const thread: Thread = {
      id: ThreadId.make(randomUUID()),
      projectId: ProjectId.make(randomUUID()),
      title: "Stories",
      provider: "claude",
      defaultModel: null,
      folder: worktree,
      branch: "main",
      baseCommit: "test",
      createdAt: new Date(0).toISOString(),
    };
    await Effect.gen(function* () {
      const stories = yield* Stories;
      const open = yield* Scope.make();
      const bundle = yield* stories
        .open(thread, "tests/hud.story.luau", false)
        .pipe(Effect.flatMap(Stream.runHead), Effect.map(Option.getOrThrow), Scope.provide(open));
      expect(bundle.id).toMatch(/^hephaistos-story-[a-f0-9-]{36}-[a-zA-Z0-9]{6}$/);
      const manifest = yield* stories.read(bundle.id, "bundle.json");
      expect(JSON.parse(new TextDecoder().decode(Option.getOrThrow(manifest)))).toEqual({
        story: join(worktree, "tests/hud.story.luau"),
      });
      for (const file of ["bundle-summary.json", "../" + bundle.id + "/bundle.json"])
        expect(Option.isNone(yield* stories.read(bundle.id, file))).toBe(true);
      expect(Option.isNone(yield* stories.read("other", "bundle.json"))).toBe(true);
      yield* Scope.close(open, Exit.void);
      expect(Option.isNone(yield* stories.read(bundle.id, "bundle.json"))).toBe(true);
    }).pipe(
      Effect.provide(Layer.provide(Stories.layer(folder, tool), NodeFileSystem.layer)),
      Effect.runPromise,
    );
  } finally {
    if (previous === undefined) delete process.env.HEPHAISTOS_STUDIO_VERSIONS;
    else process.env.HEPHAISTOS_STUDIO_VERSIONS = previous;
    await rm(folder, { recursive: true, force: true });
  }
});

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
