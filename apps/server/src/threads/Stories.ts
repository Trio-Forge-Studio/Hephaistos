import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  type StoryBundle,
  type Thread,
  type ThreadError,
  type ThreadId,
} from "@rofoundry/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RcMap from "effect/RcMap";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { build } from "../mcp/Build.ts";
import { Archive, runtimePackage, RuntimeError } from "../toolchain/Runtime.ts";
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

const storyEntry = Effect.fn("Stories.entry")(function* (
  fs: FileSystem.FileSystem,
  folder: string,
  story: string,
) {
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

/** The newest Studio under a Windows `Roblox/Versions` folder, as RUR finds it on Windows. */
export async function studioContent(versions: string) {
  const installs = await Promise.all(
    (await readdir(versions).catch(() => [])).map(async (name) => {
      const root = join(versions, name);
      const [studio, fonts, folder] = await Promise.all(
        [join(root, "RobloxStudioBeta.exe"), join(root, "content/fonts"), root].map((path) =>
          stat(path).catch(() => undefined),
        ),
      );
      return studio?.isFile() && fonts?.isDirectory() && folder
        ? [{ content: join(root, "content"), modified: folder.mtimeMs }]
        : [];
    }),
  );
  return installs.flat().toSorted((a, b) => b.modified - a.modified)[0]?.content;
}

const bundleFile = /^(?:bundle\.json|(?:rur-web|bundle\.\d+)\.gz\.wasm)$/;
const failureText = (error: unknown) =>
  error instanceof Error && "stderr" in error && typeof error.stderr === "string"
    ? error.stderr
    : "";

const make = Effect.fn("Stories.make")(function* (dataDirectory: string, tool: string) {
  const linux = process.platform === "linux";
  const manifest = join(tool, "download.json");
  const fs = yield* FileSystem.FileSystem;
  const download = yield* fs.readFileString(manifest).pipe(
    Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(Archive))),
    Effect.map((archive) => runtimePackage(dataDirectory, "rur", archive)),
    Effect.mapError(() => problem("The story renderer manifest is damaged. Reinstall Rofoundry.")),
    Effect.cached,
  );
  const renderer = existsSync(manifest)
    ? Effect.flatMap(download, (runtime) =>
        Effect.tryPromise({
          try: runtime.ensure,
          catch: (cause) =>
            problem(
              cause instanceof RuntimeError
                ? cause.message
                : "Could not install the story renderer.",
            ),
        }),
      )
    : Effect.succeed(tool);
  const gates = yield* RcMap.make({ lookup: (_id: ThreadId) => Semaphore.make(1) });
  const bundles = new Map<string, string>();
  // Studio is a Windows program. The Linux engine reads its fonts through the Windows drive mount.
  const environment = Effect.gen(function* () {
    if (!linux) return { ...process.env, RUR_STATE_DIR: join(homedir(), "AppData/Local/rur") };
    const versions = process.env.ROFOUNDRY_STUDIO_VERSIONS;
    const content = versions ? yield* Effect.promise(() => studioContent(versions)) : undefined;
    if (!content)
      return yield* problem(
        "Stories use Roblox Studio's fonts. Install Studio on Windows and keep Windows drives mounted in WSL.",
      );
    return {
      ...process.env,
      RUR_ROBLOX_CONTENT: content,
      RUR_STATE_DIR: join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "rur"),
    };
  });
  const prepare = Effect.fn("Stories.prepare")(function* (
    thread: Thread,
    story: string,
    rebuild: boolean,
  ) {
    if (thread.paused) return yield* problem("Resume this thread to preview stories.");
    const { folder } = thread;
    if (!(yield* list(folder)).includes(story))
      return yield* problem("This story is no longer in the worktree.");
    const engine = linux ? join(tool, "rur-native") : join(yield* renderer, "rur-native.exe");
    if (!existsSync(engine))
      return yield* problem("The story renderer is missing. Reinstall Rofoundry.");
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
    const entry = yield* storyEntry(fs, folder, story).pipe(
      Effect.mapError(() => problem("Could not prepare the compiled story.")),
    );
    return { entry, engine, env: yield* environment };
  });
  const directory = () =>
    fs
      .makeTempDirectoryScoped({ prefix: "rofoundry-story-" + randomUUID() + "-" })
      .pipe(Effect.mapError(() => problem("Could not create a temporary story directory.")));
  const renders = Semaphore.makeUnsafe(2);
  const thumbnail = Effect.fn("Stories.thumbnail")(function* (thread: Thread, story: string) {
    const { entry, engine, env } = yield* prepare(thread, story, false);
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
            // Software Vulkan compiles its shaders during the first render on a machine.
            { cwd: thread.folder, env, windowsHide: true, signal, timeout: linux ? 120000 : 45000 },
          );
          if (JSON.parse(stdout).status !== "ok") throw problem("Could not render the story.");
          return (
            "data:image/png;base64," + (await readFile(join(dir, "render.png"))).toString("base64")
          );
        },
        catch: (error) =>
          problem(
            failureText(error).includes("WGPU adapter")
              ? "Thumbnails need a Vulkan driver. Install mesa-vulkan-drivers in the distribution."
              : "Preview unavailable. Open the story for details.",
          ),
      }),
    );
  }, Effect.scoped);
  const open = Effect.fn("Stories.open")(function* (
    thread: Thread,
    story: string,
    rebuild: boolean,
  ) {
    const { entry, engine, env } = yield* prepare(thread, story, rebuild);
    const web = join(linux ? yield* renderer : dirname(engine), "native/web");
    const dir = yield* directory();
    const script = join(tool, "tools/web/bundle.mjs");
    yield* Effect.tryPromise({
      try: (signal) =>
        run(
          process.execPath,
          [
            script,
            "--web",
            web,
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
            env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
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
    const id = basename(dir);
    yield* Effect.acquireRelease(
      Effect.sync(() => bundles.set(id, dir)),
      () => Effect.sync(() => bundles.delete(id)),
    );
    return Stream.concat(Stream.succeed({ id }), Stream.never);
  });
  return {
    open,
    thumbnail,
    read: (id: string, file: string) => {
      const dir = bundles.get(id);
      return dir && bundleFile.test(file)
        ? Effect.option(fs.readFile(join(dir, file)))
        : Effect.succeed(Option.none<Uint8Array>());
    },
  };
});

export class Stories extends Context.Service<
  Stories,
  {
    /** The bundle stays on disk and served until the scope closes. */
    readonly open: (
      thread: Thread,
      story: string,
      rebuild: boolean,
    ) => Effect.Effect<Stream.Stream<StoryBundle>, ThreadError, Scope.Scope>;
    readonly thumbnail: (thread: Thread, story: string) => Effect.Effect<string, ThreadError>;
    /** One part of an open bundle. */
    readonly read: (id: string, file: string) => Effect.Effect<Option.Option<Uint8Array>>;
  }
>()("@rofoundry/server/threads/Stories") {
  static readonly layer = (dataDirectory: string, tool: string) =>
    Layer.effect(Stories, make(dataDirectory, tool));
}
