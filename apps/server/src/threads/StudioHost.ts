import { inLinuxEngine } from "../wsl/Channel.ts";
import * as Linux from "../wsl/LinuxStudio.ts";
import { freemem } from "node:os";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  defaultStudioMemoryThresholdGiB,
  StudioMemoryThresholdGiB,
  type StudioState,
  type StudioSession,
  type ThreadError,
  ThreadId,
} from "@hephaistos/contracts";
import { log } from "@hephaistos/contracts/diagnostics";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Latch from "effect/Latch";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { auditTool } from "../audits/Audit.ts";
import { build } from "../mcp/Build.ts";
import type { Tool, Workspace } from "../mcp/Gateway.ts";
import { playtestTool } from "../playtest/Playtest.ts";
import { timeoutMessage, unresponsiveMessage } from "../studio/Companion.ts";
import { hasOwner } from "../studio/Ownership.ts";
import { bundledPlugin } from "../studio/Plugin.ts";
import { createStudio, recoverStudio, startCompiler as createCompiler } from "../studio/Studio.ts";
import { provision } from "../toolchain/Toolchain.ts";
import { problem } from "./Conversation.ts";

type Session = Awaited<ReturnType<typeof createStudio>>;
const failure = (error: unknown) =>
  problem(error instanceof Error ? error.message : "Studio did not respond.");
const io = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: failure });

const gib = 1024 ** 3;
export const launchWarning = (availableBytes: number, thresholdGiB: number) =>
  availableBytes < thresholdGiB * gib
    ? `Free memory is below the Studio threshold of ${thresholdGiB} GiB.`
    : null;
const execute = promisify(execFile);
export async function workingSets(pids: number[]) {
  const result = new Map<number, number>();
  if (!pids.length || process.platform !== "win32") return result;
  const { stdout } = await execute(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-Process -Id " +
        pids.join(",") +
        " -ErrorAction SilentlyContinue | ForEach-Object { Write-Output ( [string]$_.Id + ',' + [string]$_.WorkingSet64 ) }",
    ],
    { windowsHide: true, timeout: 4000 },
  );
  for (const line of stdout.trim().split(/\r?\n/)) {
    const [pid, bytes] = line.split(",").map(Number);
    if (pid && bytes) result.set(pid, bytes);
  }
  return result;
}

export const make = Effect.fn("StudioHost.make")(function* (
  dataDirectory: string,
  options: {
    available?: typeof freemem;
    sample?: typeof workingSets;
    canLaunch?: (threadId: string) => Effect.Effect<void, ThreadError>;
    pluginSource?: string;
    desktop?: "user" | "hidden";
  } = {},
) {
  if (inLinuxEngine) yield* io(Linux.sample).pipe(Effect.orDie);
  const available = options.available ?? (inLinuxEngine ? Linux.available : freemem);
  const sample = options.sample ?? workingSets;
  const guard = yield* Semaphore.make(1);
  const thresholdFile = join(dataDirectory, "studio-memory-gib");
  let memoryThresholdGiB = yield* io(() => readFile(thresholdFile, "utf8")).pipe(
    Effect.map(Number),
    Effect.flatMap(Schema.decodeUnknownEffect(StudioMemoryThresholdGiB)),
    Effect.orElseSucceed(() => defaultStudioMemoryThresholdGiB),
  );
  let multiplayer: Session | undefined;
  const authorizeMultiplayer = Effect.fn("StudioHost.multiplayer")(function* (session: Session) {
    if (options.canLaunch) yield* options.canLaunch(session.threadId);
    if (live.get(session.threadId)?.session !== session || session.exited() || unavailable(session))
      return yield* problem("The multiplayer Studio is no longer available.");
    if (multiplayer) return yield* problem("Another multiplayer test is running.");
    if (inLinuxEngine) yield* io(Linux.sample);
    if (available() < memoryThresholdGiB * gib)
      return yield* problem(
        `Two-player Play requires ${memoryThresholdGiB} GiB free after opening Studio. Close another session first.`,
      );
    multiplayer = session;
    return yield* Effect.succeed(
      Effect.sync(() => {
        if (multiplayer === session) multiplayer = undefined;
      }),
    );
  }, guard.withPermits(1));
  const active = yield* Latch.make();
  const live = new Map<string, { session: Session; folder: string }>();
  const retiring = new WeakSet<Session>();
  const unavailable = (session: Session) => retiring.has(session) || session.unresponsive();
  const ready = (session: Session) =>
    unavailable(session) ? Effect.fail(problem(unresponsiveMessage)) : Effect.succeed(session);
  const compilers = new Map<string, Awaited<ReturnType<typeof createCompiler>>>();
  const sessions = new Map<string, StudioSession>();
  function snapshot(): StudioState {
    const availableBytes = available();
    return {
      sessions: [...sessions.values()],
      availableBytes,
      memoryThresholdGiB,
      launchWarning: launchWarning(availableBytes, memoryThresholdGiB),
    };
  }
  const state = yield* SubscriptionRef.make(snapshot());
  const publish = () => SubscriptionRef.set(state, snapshot());
  const setMemoryThreshold = Effect.fn("StudioHost.setMemoryThreshold")(
    function* (value: number) {
      yield* io(async () => {
        await writeFile(thresholdFile + ".tmp", String(value));
        await rename(thresholdFile + ".tmp", thresholdFile);
      });
      memoryThresholdGiB = value;
      yield* publish();
    },
    Effect.uninterruptible,
    guard.withPermits(1),
  );
  const recover = Effect.gen(function* () {
    if (!(yield* io(() => hasOwner(dataDirectory)))) return;
    const { env } = yield* provision(dataDirectory).pipe(Effect.mapError(failure));
    yield* io(() =>
      recoverStudio(dataDirectory, env, new Set([...live.keys(), ...compilers.keys()])),
    );
  });
  const report = Effect.catch(() => log("studio.maintenanceFailed"));
  yield* recover.pipe(
    Effect.uninterruptible,
    guard.withPermits(1),
    report,
    Effect.forkScoped({ startImmediately: true }),
  );
  const retire = Effect.fnUntraced(function* (session: Session) {
    retiring.add(session);
    yield* io(session.close).pipe(
      Effect.tapError(() => {
        const entry = sessions.get(session.threadId);
        if (entry) sessions.set(session.threadId, { ...entry, phase: "unresponsive" });
        return publish();
      }),
    );
    live.delete(session.threadId);
    sessions.delete(session.threadId);
    if (!live.size) yield* active.close;
    yield* publish();
  });
  const inspect = Effect.gen(function* () {
    for (const { session } of live.values())
      if (session.exited()) yield* retire(session).pipe(report);
  });
  const studioOptions = (workspace: Workspace, env: NodeJS.ProcessEnv) => ({
    dataDirectory,
    env,
    threadId: ThreadId.make(workspace.threadId),
    worktree: workspace.folder,
    pluginSource: options.pluginSource ?? bundledPlugin(),
    desktop:
      options.desktop ??
      (process.env["HEPHAISTOS_STUDIO_HIDDEN"] === "1" ? ("hidden" as const) : ("user" as const)),
  });
  const startCompiler = Effect.fn("StudioHost.startCompiler")(
    function* (workspace: Workspace) {
      const { threadId } = workspace;
      if (options.canLaunch) yield* options.canLaunch(threadId);
      if (live.has(threadId) || compilers.has(threadId))
        return yield* problem("This thread already owns a Forge session.");
      const { env } = yield* provision(dataDirectory).pipe(Effect.mapError(failure));
      const compiler = yield* io(() => createCompiler(studioOptions(workspace, env)));
      compilers.set(threadId, compiler);
      return { sessionId: compiler.sessionId, running: compiler.running };
    },
    Effect.uninterruptible,
    guard.withPermits(1),
  );
  const stopCompiler = Effect.fn("StudioHost.stopCompiler")(
    function* (threadId: string) {
      const compiler = compilers.get(threadId);
      if (!compiler) return false;
      if (live.has(threadId)) return yield* problem("Close Studio before stopping its compiler.");
      yield* io(compiler.close);
      return compilers.delete(threadId);
    },
    Effect.uninterruptible,
    guard.withPermits(1),
  );
  const launch = Effect.fn("StudioHost.launch")(
    function* (
      workspace: Workspace,
      confirmLowMemory = false,
      prepared?: Effect.Success<ReturnType<typeof build>>,
    ) {
      if (options.canLaunch) yield* options.canLaunch(workspace.threadId);
      yield* inspect;
      const existing = live.get(workspace.threadId);
      if (existing) {
        if (existing.folder !== workspace.folder)
          return yield* problem("This thread's worktree changed.");
        return yield* ready(existing.session);
      }
      const threadId = ThreadId.make(workspace.threadId);
      if (multiplayer)
        return yield* problem(
          "Wait for the multiplayer test to finish before opening another Studio.",
        );
      yield* recover.pipe(report);
      if (inLinuxEngine) yield* io(Linux.sample);
      const warning = snapshot().launchWarning;
      if (warning && !confirmLowMemory) return yield* problem(warning);
      sessions.set(threadId, { threadId, phase: "starting" });
      yield* publish();
      return yield* Effect.gen(function* () {
        const compiled =
          prepared ??
          (yield* build(dataDirectory, workspace.folder).pipe(Effect.mapError(failure)));
        if (compiled.isError) return yield* problem("Fix the build errors before opening Studio.");
        const { env } = yield* provision(dataDirectory).pipe(Effect.mapError(failure));
        const session = yield* io(() =>
          inLinuxEngine
            ? Linux.linuxStudio(studioOptions(workspace, env), confirmLowMemory, memoryThresholdGiB)
            : createStudio(studioOptions(workspace, env), compilers.get(threadId)),
        );
        live.set(threadId, { session, folder: workspace.folder });
        yield* active.open;
        sessions.set(threadId, {
          threadId,
          phase: "ready",
          pid: session.studio.pid,
          port: session.rojo.port,
          version: session.companionVersion,
        });
        yield* publish();
        return session;
      }).pipe(
        Effect.onError(() => {
          sessions.delete(threadId);
          return publish();
        }),
      );
    },
    Effect.uninterruptible,
    guard.withPermits(1),
  );
  const acquire = (workspace: Workspace, confirmLowMemory = false) =>
    Effect.suspend(() => {
      const existing = live.get(workspace.threadId);
      if (!existing || existing.folder !== workspace.folder || existing.session.exited())
        return launch(workspace, confirmLowMemory);
      return Effect.gen(function* () {
        if (options.canLaunch) yield* options.canLaunch(workspace.threadId);
        if (live.get(workspace.threadId) !== existing)
          return yield* problem("This thread's Studio session changed.");
        return yield* ready(existing.session);
      });
    });
  const close = Effect.fn("StudioHost.close")(
    function* (threadId: string | undefined) {
      if (threadId !== undefined) {
        const entry = live.get(threadId);
        if (entry) yield* retire(entry.session);
        return;
      }
      for (const { session } of live.values()) yield* retire(session).pipe(report);
    },
    Effect.uninterruptible,
    guard.withPermits(1),
  );
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      yield* close(undefined).pipe(report);
      for (const id of compilers.keys()) yield* stopCompiler(id).pipe(report);
    }),
  );
  yield* active.await.pipe(
    Effect.andThen(Effect.sleep("2 seconds")),
    Effect.andThen(
      Effect.gen(function* () {
        let changed = false;
        for (const [id, { session }] of live) {
          const entry = sessions.get(id);
          const phase = unavailable(session) ? "unresponsive" : "ready";
          if (!entry || entry.phase === phase) continue;
          sessions.set(id, { ...entry, phase });
          changed = true;
        }
        if (changed) yield* publish();
      }),
    ),
    Effect.forever,
    Effect.forkScoped,
  );
  yield* active.await.pipe(
    Effect.andThen(Effect.sleep("2 seconds")),
    Effect.andThen(inspect.pipe(Effect.uninterruptible, guard.withPermits(1), report)),
    Effect.forever,
    Effect.forkScoped,
  );
  yield* Effect.gen(function* () {
    const pids = Array.from(live.values(), (entry) => entry.session.studio.pid);
    const sizes = yield* io(async () => {
      if (!inLinuxEngine) return sample(pids);
      const hostState = await Linux.sample();
      const hostSizes = new Map<number, number>();
      for (const { session } of live.values()) {
        const entry = hostState.sessions.find((s) => s.session === session.sessionId);
        if (entry) hostSizes.set(session.studio.pid, entry.memory);
      }
      return hostSizes;
    }).pipe(Effect.orElseSucceed(() => new Map<number, number>()));
    for (const [id, entry] of sessions) {
      const memoryBytes = entry.pid && sizes.get(entry.pid);
      if (memoryBytes) sessions.set(id, { ...entry, memoryBytes });
    }
    yield* publish();
  }).pipe(Effect.schedule(Schedule.spaced("8 seconds")), Effect.forkScoped);
  const strings = Schema.Array(Schema.String);
  const query = { path: strings, properties: Schema.optionalKey(strings) };
  const tools: Tool[] = [
    playtestTool(
      dataDirectory,
      (workspace, compiled) => launch(workspace, false, compiled),
      authorizeMultiplayer,
    ),
    auditTool(acquire),
    {
      name: "studio_query",
      description:
        "Inspect a synced instance by path segments from game, e.g. [ReplicatedStorage, TS, config]. Use properties [Source] to verify a script. Opens this thread's Studio on demand.",
      parameters: query,
      run: (workspace, args) =>
        Effect.gen(function* () {
          const input = yield* Schema.decodeUnknownEffect(Schema.Struct(query))(args);
          const studio = yield* acquire(workspace);
          const result = yield* io(() => studio.query(input));
          return {
            structuredContent: {
              ...result,
              rojoPort: studio.rojo.port,
              companion: studio.companionVersion,
            },
          };
        }),
    },
    {
      name: "studio_run",
      description: "Run Luau in the paired edit place and return its first result.",
      parameters: { code: Schema.NonEmptyString },
      run: (workspace, args) =>
        Effect.gen(function* () {
          const session = yield* acquire(workspace);
          const code = yield* Schema.decodeUnknownEffect(Schema.NonEmptyString)(args.code);
          return { structuredContent: yield* io(() => session.run(code)) };
        }),
    },
    {
      name: "studio_logs",
      description: "Read recent output from this thread's paired Studio.",
      parameters: {
        limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
      },
      run: (workspace, args) =>
        Effect.gen(function* () {
          const session = yield* acquire(workspace);
          return {
            structuredContent: {
              entries: yield* io(() =>
                session.logs(typeof args.limit === "number" ? args.limit : 100),
              ),
            },
          };
        }),
    },
    {
      name: "studio_screenshot",
      description: "Capture the paired Studio viewport as a PNG.",
      parameters: {},
      run: (workspace) =>
        Effect.gen(function* () {
          const session = yield* acquire(workspace);
          const { width, height, data, mimeType } = yield* io(session.screenshot);
          return { structuredContent: { width, height }, images: [{ data, mimeType }] };
        }),
    },
  ];
  const connected = (threadId: string, folder: string) => {
    const entry = live.get(threadId);
    return entry &&
      entry.folder === folder &&
      !entry.session.exited() &&
      !unavailable(entry.session)
      ? entry.session
      : undefined;
  };
  const notify = (tool: Tool): Tool => ({
    ...tool,
    run: (workspace, args) =>
      tool.run(workspace, args).pipe(
        Effect.catchIf(
          (error) => error.message === unresponsiveMessage || error.message === timeoutMessage,
          (error) =>
            Effect.succeed({ isError: true, structuredContent: { message: error.message } }),
        ),
      ),
  });
  return {
    tools: tools.map(notify),
    setMemoryThreshold,
    snapshot,
    acquire,
    close,
    connected,
    startCompiler,
    stopCompiler,
    release: (id: string) => close(id).pipe(Effect.andThen(stopCompiler(id)), Effect.asVoid),
    watch: SubscriptionRef.changes(state),
  };
});
