import { freemem } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as Path from "node:path";
import { type StudioState, type StudioSession, ThreadId } from "@hephaistos/contracts";
import { log } from "@hephaistos/contracts/diagnostics";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Latch from "effect/Latch";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { build } from "../mcp/Build.ts";
import type { Tool, Workspace } from "../mcp/Gateway.ts";
import { hasOwner } from "../studio/Ownership.ts";
import { createStudio, recoverStudio } from "../studio/Studio.ts";
import { provision } from "../toolchain/Toolchain.ts";
import { problem } from "./Conversation.ts";

type Session = Awaited<ReturnType<typeof createStudio>>;
const failure = (error: unknown) =>
  problem(error instanceof Error ? error.message : "Studio did not respond.");
const io = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: failure });

const gib = 1024 ** 3;
export const launchWarning = (availableBytes: number) =>
  availableBytes < 4.5 * gib
    ? "Studio needs about 3 GiB. Free some memory to leave 1.5 GiB for Windows."
    : null;
const execute = promisify(execFile);
async function workingSets(pids: number[]) {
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
    pluginSource?: string;
    desktop?: "user" | "hidden";
  } = {},
) {
  const { available = freemem, sample = workingSets } = options;
  const guard = yield* Semaphore.make(1);
  const active = yield* Latch.make();
  const live = new Map<string, { session: Session; folder: string }>();
  const sessions = new Map<string, StudioSession>();
  function snapshot(): StudioState {
    const availableBytes = available();
    return {
      sessions: [...sessions.values()],
      availableBytes,
      launchWarning: launchWarning(availableBytes),
    };
  }
  const state = yield* SubscriptionRef.make(snapshot());
  const publish = () => SubscriptionRef.set(state, snapshot());
  const recover = Effect.gen(function* () {
    if (!(yield* io(() => hasOwner(dataDirectory)))) return;
    const { env } = yield* provision(dataDirectory).pipe(Effect.mapError(failure));
    yield* io(() => recoverStudio(dataDirectory, env, new Set(live.keys())));
  });
  const report = Effect.catch(() => log("studio.maintenanceFailed"));
  yield* recover.pipe(
    Effect.uninterruptible,
    guard.withPermits(1),
    report,
    Effect.forkScoped({ startImmediately: true }),
  );
  const retire = Effect.fnUntraced(function* (session: Session) {
    live.delete(session.threadId);
    sessions.delete(session.threadId);
    if (!live.size) yield* active.close;
    yield* publish();
    yield* io(session.close);
  });
  const inspect = Effect.gen(function* () {
    for (const { session } of live.values())
      if (session.exited()) yield* retire(session).pipe(report);
  });
  const launch = Effect.fn("StudioHost.launch")(
    function* (workspace: Workspace, confirmLowMemory: boolean = false) {
      yield* inspect;
      const existing = live.get(workspace.threadId);
      if (existing) {
        if (existing.folder !== workspace.folder)
          return yield* problem("This thread's worktree changed.");
        return existing.session;
      }
      const threadId = ThreadId.make(workspace.threadId);
      yield* recover.pipe(report);
      const warning = snapshot().launchWarning;
      if (warning && !confirmLowMemory) return yield* problem(warning);
      sessions.set(threadId, { threadId, phase: "starting" });
      yield* publish();
      return yield* Effect.gen(function* () {
        const compiled = yield* build(dataDirectory, workspace.folder).pipe(
          Effect.mapError(failure),
        );
        if (compiled.isError) return yield* problem("Fix the build errors before opening Studio.");
        const { env } = yield* provision(dataDirectory).pipe(Effect.mapError(failure));
        const session = yield* io(() =>
          createStudio({
            dataDirectory,
            threadId,
            env,
            worktree: workspace.folder,
            pluginSource:
              options.pluginSource ?? Path.resolve(__dirname, "../../studio-plugin/Companion.lua"),
            desktop:
              options.desktop ??
              (process.env["HEPHAISTOS_STUDIO_HIDDEN"] === "1" ? "hidden" : "user"),
          }),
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
      return existing && existing.folder === workspace.folder && !existing.session.exited()
        ? Effect.succeed(existing.session)
        : launch(workspace, confirmLowMemory);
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
  yield* Effect.addFinalizer(() => close(undefined).pipe(report));
  yield* active.await.pipe(
    Effect.andThen(Effect.sleep("2 seconds")),
    Effect.andThen(inspect.pipe(Effect.uninterruptible, guard.withPermits(1), report)),
    Effect.forever,
    Effect.forkScoped,
  );
  yield* Effect.gen(function* () {
    const pids = Array.from(live.values(), (entry) => entry.session.studio.pid);
    const sizes = yield* io(() => sample(pids)).pipe(
      Effect.orElseSucceed(() => new Map<number, number>()),
    );
    for (const [id, entry] of sessions) {
      const memoryBytes = entry.pid && sizes.get(entry.pid);
      if (memoryBytes) sessions.set(id, { ...entry, memoryBytes });
    }
    yield* publish();
  }).pipe(Effect.schedule(Schedule.spaced("8 seconds")), Effect.forkScoped);
  const strings = Schema.Array(Schema.String);
  const query = { path: strings, properties: Schema.optionalKey(strings) };
  const tools: Tool[] = [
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
          return { structuredContent: { width, height }, image: { data, mimeType } };
        }),
    },
  ];
  const connected = (threadId: string, folder: string) => {
    const entry = live.get(threadId);
    return entry && entry.folder === folder && !entry.session.exited() ? entry.session : undefined;
  };
  return { tools, acquire, close, connected, watch: SubscriptionRef.changes(state) };
});
