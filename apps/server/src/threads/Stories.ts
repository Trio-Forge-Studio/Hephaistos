import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import {
  StoryControl,
  StoryDelta,
  storyViewport,
  type StoryCommand,
  type Thread,
  type ThreadId,
} from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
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

const reply = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.String,
      message: Schema.optionalKey(Schema.String),
      controls: Schema.optionalKey(Schema.Unknown),
      delta: Schema.optionalKey(
        Schema.Struct({
          header: Schema.optionalKey(Schema.Struct({ failure: Schema.optionalKey(Schema.String) })),
          nodes: Schema.Unknown,
          removed: Schema.Unknown,
          layers: Schema.optionalKey(Schema.Unknown),
        }),
      ),
    }),
  ),
);
const decode = Schema.decodeUnknownSync(StoryDelta);
const control = Schema.is(StoryControl);
const array = (items: unknown): readonly unknown[] => (Array.isArray(items) ? items : []);

export function parseReply(line: string) {
  const { type, message, delta, controls } = reply(line);
  if (type === "error" || delta?.header?.failure)
    throw problem(delta?.header?.failure ?? message ?? "Story failed.");
  const scene = delta
    ? decode({
        nodes: array(delta.nodes),
        removed: array(delta.removed),
        ...(delta.layers !== undefined && { layers: array(delta.layers) }),
      })
    : null;
  return { scene, controls: array(controls).filter(control) };
}

function launch(exe: string, folder: string, story: string) {
  const { width, height } = storyViewport;
  const repo = join(process.env.LOCALAPPDATA ?? homedir(), "rur");
  const requested = new Set<string>();
  let remainingImageBytes = 8 * 1024 * 1024;
  const child = spawn(
    exe,
    [
      "engine",
      "--repo",
      repo,
      "--story",
      story,
      "--rojo",
      join(folder, "default.project.json"),
      "--viewport",
      width + "x" + height,
      "--scale",
      "1",
      "--time",
      "0",
      "--session",
      "1",
    ],
    { cwd: folder, windowsHide: true },
  );
  const reader = createInterface({ input: child.stdout });
  const lines = (async function* () {
    for await (const line of reader) if (line.startsWith("@@RUR ")) yield line.slice(6);
  })();
  let reason = "";
  let pending = false;
  const stop = () => {
    reader.close();
    if (child.exitCode === null) child.kill();
  };
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    reason = (reason + chunk).slice(-1024);
  });
  const failed = (error: Error) => {
    reason = error.message;
    stop();
  };
  child.on("error", failed);
  child.stdin.on("error", failed);
  child.stdout.on("error", failed);
  const request = (command?: StoryCommand) =>
    Effect.tryPromise({
      try: async () => {
        if (pending) throw problem("Another frame is still running.");
        pending = true;
        try {
          if (command) child.stdin.write(JSON.stringify(command) + "\n");
          const line = await lines.next();
          if (line.done) throw problem(reason || "The story session ended. Rebuild to reconnect.");
          const result = parseReply(line.value);
          if (!result.scene) return result;
          const images: Record<string, string> = {};
          await Promise.all(
            result.scene.nodes.map(async ({ image }) => {
              if (!image || requested.has(image.uri)) return;
              const id = /^rbxassetid:\/\/(\d{1,20})$/.exec(image.uri)?.[1];
              if (!id) return;
              requested.add(image.uri);
              const file = join(repo, "assets", id + ".png");
              const info = await stat(file).catch(() => undefined);
              if (!info?.isFile() || info.size > remainingImageBytes) return;
              remainingImageBytes -= info.size;
              const png = await readFile(file).catch(() => undefined);
              if (png?.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
                images[image.uri] = "data:image/png;base64," + png.toString("base64");
            }),
          );
          return { ...result, scene: { ...result.scene, images } };
        } finally {
          pending = false;
        }
      },
      catch: (error) =>
        problem(error instanceof Error ? error.message : "Could not read the story frame."),
    }).pipe(
      Effect.timeoutOrElse({
        duration: "15 seconds",
        orElse: () => Effect.fail(problem("The story stopped responding.")),
      }),
      Effect.onError(() => Effect.sync(stop)),
    );
  return { stop, request };
}

export function makeStories(dataDirectory: string) {
  const sessions = new Map<string, { threadId: ThreadId; session: ReturnType<typeof launch> }>();
  const open = Effect.fn("Stories.open")(function* (
    thread: Thread,
    story: string,
    rebuild: boolean,
  ) {
    if (thread.paused) return yield* problem("Resume this thread to preview stories.");
    const { folder } = thread;
    const exe = join(
      homedir(),
      ".rokit/tool-storage/anime-vanguards/roblox-ui-renderer/0.20.0/roblox-ui-renderer.exe",
    );
    if (process.platform !== "win32") return yield* problem("Stories require the Windows engine.");
    if (!existsSync(exe))
      return yield* problem(
        "Install RUR 0.20.0 with Rokit. Run rokit add --global Anime-Vanguards/roblox-ui-renderer@0.20.0 rur-native and reopen Stories.",
      );
    if (!(yield* list(folder)).includes(story))
      return yield* problem("This story is no longer in the worktree.");
    if (rebuild || !existsSync(join(folder, "out")) || /\.tsx?$/.test(story)) {
      const result = yield* build(dataDirectory, folder).pipe(
        Effect.mapError(() => problem("The project build failed. Check the game dependencies.")),
      );
      if (result.isError) {
        const message = result.structuredContent.errors[0]?.message;
        return yield* problem(typeof message === "string" ? message : "The game build failed.");
      }
    }
    const entry = yield* storyEntry(folder, story).pipe(
      Effect.mapError(() => problem("Could not prepare the compiled story.")),
    );
    const sessionId = randomUUID();
    const session = yield* Effect.acquireRelease(
      Effect.try({
        try: () => launch(exe, folder, entry),
        catch: () => problem("Could not start RUR."),
      }),
      (current) =>
        Effect.sync(() => {
          sessions.delete(sessionId);
          current.stop();
        }),
    );
    const { scene, controls } = yield* session.request();
    if (!scene) return yield* problem("RUR returned no scene.");
    sessions.set(sessionId, { threadId: thread.id, session });
    return Stream.concat(Stream.succeed({ sessionId, scene, controls }), Stream.never);
  });
  const step = Effect.fnUntraced(function* ({
    threadId,
    sessionId,
    command,
  }: {
    threadId: ThreadId;
    sessionId: string;
    command: StoryCommand;
  }) {
    const owner = sessions.get(sessionId);
    if (!owner || owner.threadId !== threadId)
      return yield* problem("This story is no longer open. Rebuild to reconnect.");
    return (yield* owner.session.request(command)).scene;
  });
  return { open, step };
}
