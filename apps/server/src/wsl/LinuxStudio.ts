import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { once } from "node:events";
import * as Schema from "effect/Schema";
import { OpenSession, type createStudio, type StudioOptions } from "../studio/Studio.ts";
import { companionVersion, studioResults } from "../studio/Companion.ts";
import { host, type HostRequest } from "./Channel.ts";
import { collect, delta } from "./Mirror.ts";
import { WslError } from "./Setup.ts";

type Session = Awaited<ReturnType<typeof createStudio>>;
const frames = Schema.Array(Schema.Struct({ atMs: Schema.Int, data: Schema.String }));
const native = Schema.Struct({
  threadId: Schema.String,
  sessionId: OpenSession.fields.sessionId,
  studio: OpenSession.fields.services.fields.studio,
  rojo: OpenSession.fields.services.fields.rojo,
  rojoSessionId: Schema.String,
  companionVersion: Schema.Literal(companionVersion),
});
const state = Schema.Struct({
  available: Schema.Finite,
  sessions: Schema.Array(
    Schema.Struct({
      session: Schema.String,
      exited: Schema.Boolean,
      stalled: Schema.Boolean,
      memory: Schema.Finite,
    }),
  ),
});
let last: typeof state.Type = { available: 0, sessions: [] };
export const available = () => last.available;
export async function sample() {
  last = await host(state, "state");
  return last;
}
const open = new Map<string, () => Promise<void>>();
export async function syncBuild(folder: string) {
  await open.get(folder)?.();
}

export async function linuxStudio(
  options: StudioOptions,
  confirmLowMemory: boolean,
  memoryThresholdGiB: number,
): Promise<Session> {
  const { threadId, worktree, env } = options;
  const config = join(worktree, "default.project.json");
  const project = await readFile(config, "utf8");
  let previous = await collect(worktree);
  const remote = await host(
    native,
    "open",
    [project, delta(new Map(), previous), confirmLowMemory, memoryThresholdGiB],
    threadId,
  );
  const send = <T>(
    schema: Schema.Codec<T, unknown>,
    method: HostRequest["method"],
    ...args: unknown[]
  ) => host(schema, method, args, threadId, remote.sessionId);
  const status = () => last.sessions.find((s) => s.session === remote.sessionId);
  let stamp = 0;
  let closed = false;
  let syncFailed = false;
  let queue = Promise.resolve();
  const sync = () => {
    queue = queue.then(async () => {
      if (closed) return;
      if ((await readFile(config, "utf8")) !== project)
        throw new WslError({ message: "Reopen Studio after changing the Rojo project." });
      const next = await collect(worktree);
      const changes = delta(previous, next);
      if (changes.length) {
        await send(Schema.Void, "sync", changes);
        previous = next;
        stamp++;
      }
      syncFailed = false;
    });
    const result = queue;
    queue = queue.catch(() => {
      syncFailed = true;
    });
    return result;
  };
  const compiler = spawn(
    process.execPath,
    [join(worktree, "node_modules/roblox-ts/out/CLI/cli.js"), "--watch"],
    { cwd: worktree, env, stdio: ["ignore", "pipe", "ignore"] },
  );
  const stopped = once(compiler, "close").catch(() => undefined);
  let building = true;
  let errors = false;
  const ready = Promise.withResolvers<void>();
  const timer = setTimeout(
    () => ready.reject(new WslError({ message: "The Linux compiler did not become ready." })),
    90000,
  );
  const lines = createInterface({ input: compiler.stdout });
  lines.on("line", (line) => {
    if (line.includes("Starting incremental compilation")) {
      building = true;
      stamp++;
    }
    if (!line.includes("Watching for file changes.")) return;
    building = false;
    errors = !line.includes("Found 0 errors.");
    if (errors) ready.reject(new WslError({ message: "The Linux compiler reported errors." }));
    else void sync().then(ready.resolve, ready.reject);
  });
  void stopped.then(() => ready.reject(new WslError({ message: "The Linux compiler stopped." })));
  const abort = new AbortController();
  async function close() {
    closed = true;
    open.delete(worktree);
    abort.abort();
    compiler.kill();
    await stopped;
    await queue;
    await send(Schema.Void, "close");
  }
  try {
    await ready.promise;
    const map = watch(join(worktree, "map"), { recursive: true, signal: abort.signal }, () => {
      void sync().catch(() => {});
    });
    map.on("error", () => {
      syncFailed = true;
    });
    open.set(worktree, sync);
  } catch (error) {
    await close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
  return {
    ...remote,
    exited: () =>
      closed || compiler.exitCode !== null || compiler.signalCode !== null || !!status()?.exited,
    unresponsive: () => syncFailed || !!status()?.stalled,
    buildStamp: async () => {
      await sync();
      if (building || errors || compiler.exitCode !== null)
        throw new WslError({ message: "Wait for an error-free Linux build." });
      return String(stamp);
    },
    query: (request) => send(studioResults.query, "query", request),
    run: (code) => send(studioResults.run, "run", code),
    logs: (limit) => send(studioResults.logs, "logs", limit ?? 100),
    screenshot: () => send(studioResults.screenshot, "screenshot"),
    captureClient: (request) => send(frames, "captureClient", request),
    capturePart: (...args) => send(studioResults.capturePart, "capturePart", ...args),
    confirmPart: async (nonce, finish) => {
      if (finish) await sync();
      return send(studioResults.confirmPart, "confirmPart", nonce, finish);
    },
    fingerprint: (services) => send(studioResults.fingerprint, "fingerprint", services),
    play: (...args) => send(studioResults.play, "play", ...args),
    playResult: (...args) => send(studioResults.playResult, "playResult", ...args),
    close,
  };
}
