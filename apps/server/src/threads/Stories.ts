import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { storyTools, type Thread, type ThreadId } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as RcMap from "effect/RcMap";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { build } from "../mcp/Build.ts";
import { problem } from "./Conversation.ts";

export const list = (folder: string) =>
  Effect.tryPromise({
    try: async () => {
      const stories = new Set<string>();
      const sources = new Map<string, string>();
      const visit = async (dir: string): Promise<void> => {
        const dirs: string[] = [];
        for (const entry of await readdir(join(folder, dir), { withFileTypes: true })) {
          if (
            entry.name.startsWith(".") ||
            entry.name === "node_modules" ||
            entry.name === "include"
          )
            continue;
          const path = dir + entry.name;
          if (entry.isDirectory()) dirs.push(path + "/");
          if (!entry.isFile()) continue;
          if (/\.story\.luau?$/.test(entry.name)) stories.add(path);
          if (/^src\/.*\.story\.tsx?$/.test(path)) sources.set(compiledStory(path), path);
        }
        await Promise.all(dirs.map(visit));
      };
      await visit("");
      for (const [compiled, source] of sources) {
        stories.delete(compiled);
        stories.add(source);
      }
      return [...stories].toSorted();
    },
    catch: () => problem("Could not read the stories in this worktree."),
  });

function compiledStory(source: string) {
  return source.replace(/^src\//, "out/").replace(/\.tsx?$/, ".luau");
}

const storyEntry = Effect.fn("Stories.entry")(function* (folder: string, story: string) {
  if (!/\.tsx?$/.test(story)) return join(folder, story);
  const [, service, ...path] = story.replace(/\.tsx?$/, "").split("/");
  const root =
    service === "client"
      ? "game.StarterPlayer.StarterPlayerScripts.TS"
      : service === "shared"
        ? "game.ReplicatedStorage.TS"
        : service === "server"
          ? "game.ServerScriptService.TS"
          : undefined;
  if (!root) return join(folder, compiledStory(story));
  const fs = yield* FileSystem.FileSystem;
  const dir = yield* fs.makeTempDirectoryScoped();
  const entry = join(dir, "preview.story.luau");
  const modulePath = root + path.map((name) => "[" + JSON.stringify(name) + "]").join("");
  yield* fs.writeFileString(
    entry,
    `local story = require(${modulePath})
return if type(story) == "table" and story.default then story.default else story`,
  );
  return entry;
});

const run = promisify(execFile);
const tool = join(homedir(), storyTools);
const engine = join(
  homedir(),
  ".rokit/tool-storage/anime-vanguards/roblox-ui-renderer/0.20.0/roblox-ui-renderer.exe",
);

export const makeStories = Effect.fn("Stories.make")(function* (dataDirectory: string) {
  const fs = yield* FileSystem.FileSystem;
  const gates = yield* RcMap.make({ lookup: (_id: ThreadId) => Semaphore.make(1) });
  const prepare = Effect.fn("Stories.prepare")(function* (
    thread: Thread,
    story: string,
    rebuild: boolean,
  ) {
    if (thread.paused) return yield* problem("Resume this thread to preview stories.");
    if (process.platform !== "win32") return yield* problem("Stories require the Windows engine.");
    if (!existsSync(engine))
      return yield* problem(
        "Install the story renderer with rokit add --global Anime-Vanguards/roblox-ui-renderer@0.20.0 rur-native.",
      );
    const { folder } = thread;
    if (!(yield* list(folder)).includes(story))
      return yield* problem("This story is no longer in the worktree.");
    const gate = yield* RcMap.get(gates, thread.id);
    yield* gate.withPermits(1)(
      Effect.gen(function* () {
        if (
          rebuild ||
          !existsSync(join(folder, "out")) ||
          (/\.tsx?$/.test(story) && !existsSync(join(folder, compiledStory(story))))
        ) {
          const result = yield* build(dataDirectory, folder).pipe(
            Effect.mapError(() =>
              problem("The project build failed. Check the game dependencies."),
            ),
          );
          if (result.isError) {
            const message = result.structuredContent.errors[0]?.message;
            return yield* problem(typeof message === "string" ? message : "The game build failed.");
          }
        }
        return undefined;
      }),
    );
    return yield* storyEntry(folder, story).pipe(
      Effect.mapError(() => problem("Could not prepare the compiled story.")),
    );
  });
  const directory = () =>
    fs
      .makeTempDirectoryScoped({ prefix: "hephaistos-story-" + randomUUID() + "-" })
      .pipe(Effect.mapError(() => problem("Could not create a temporary story directory.")));
  const renders = Semaphore.makeUnsafe(2);
  const thumbnail = Effect.fn("Stories.thumbnail")(function* (thread: Thread, story: string) {
    const entry = yield* prepare(thread, story, false);
    const dir = yield* directory();
    return yield* renders.withPermits(1)(
      Effect.tryPromise({
        try: async (signal) => {
          const { stdout } = await run(
            engine,
            [
              "render",
              "--project",
              join(thread.folder, "default.project.json"),
              "--story",
              entry,
              "--viewport",
              "960x540",
              "--scale",
              "0.5",
              "--dir",
              dir,
              "--offline",
            ],
            { cwd: thread.folder, windowsHide: true, signal, timeout: 45000 },
          );
          if (JSON.parse(stdout).status !== "ok") throw problem("Could not render the story.");
          return (
            "data:image/png;base64," + (await readFile(join(dir, "render.png"))).toString("base64")
          );
        },
        catch: () => problem("Preview unavailable. Open the story for details."),
      }),
    );
  }, Effect.scoped);
  const open = Effect.fn("Stories.open")(function* (
    thread: Thread,
    story: string,
    rebuild: boolean,
  ) {
    const entry = yield* prepare(thread, story, rebuild);
    const dir = yield* directory();
    const script = join(tool, "tools/web/bundle.mjs");
    if (!existsSync(join(tool, ".cache/native-app/web/rur_web.wasm")))
      return yield* problem(
        "Set up RUR Web with vp run setup:stories from the Hephaistos repository.",
      );
    yield* Effect.tryPromise({
      try: (signal) =>
        run(
          process.execPath,
          [
            script,
            "--web",
            join(tool, ".cache/native-app/web"),
            "--engine",
            engine,
            "--project",
            thread.folder,
            "--story",
            entry,
            "--out",
            dir,
            "--viewport",
            "960x540",
            "--scale",
            "1",
          ],
          {
            cwd: tool,
            env: {
              ...process.env,
              ELECTRON_RUN_AS_NODE: "1",
              RUR_STATE_DIR: join(homedir(), "AppData/Local/rur"),
            },
            windowsHide: true,
            signal,
            timeout: 120000,
          },
        ),
      catch: (error) =>
        problem(
          error instanceof Error ? error.message.slice(-1600) : "Could not bundle this story.",
        ),
    });
    return Stream.concat(Stream.succeed({ id: basename(dir) }), Stream.never);
  });
  return { open, thumbnail };
});
