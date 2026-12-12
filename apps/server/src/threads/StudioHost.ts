import * as Path from "node:path";
import { type StudioState, ThreadId } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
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

export const make = Effect.fn("StudioHost.make")(function* (dataDirectory: string) {
  const guard = yield* Semaphore.make(1);
  const active = yield* Latch.make();
  const state = yield* SubscriptionRef.make<StudioState>(null);
  let current: Session | undefined;
  const recover = Effect.gen(function* () {
    if (current || !(yield* io(() => hasOwner(dataDirectory)))) return;
    const { env } = yield* provision(dataDirectory).pipe(Effect.mapError(failure));
    yield* io(() => recoverStudio(dataDirectory, env));
  });
  const report = Effect.catch((error: ReturnType<typeof problem>) => Effect.logError(error.reason));
  yield* recover.pipe(
    Effect.uninterruptible,
    guard.withPermits(1),
    report,
    Effect.forkScoped({ startImmediately: true }),
  );
  const retire = Effect.fnUntraced(function* (session: Session) {
    current = undefined;
    yield* active.close;
    yield* SubscriptionRef.set(state, null);
    yield* io(session.close);
  });
  const checkExit = Effect.gen(function* () {
    if (current?.exited()) yield* retire(current);
  });
  const acquire = Effect.fn("StudioHost.acquire")(
    function* (workspace: Workspace) {
      yield* checkExit;
      if (current) {
        if (current.threadId !== workspace.threadId)
          return yield* problem("Close Studio in the other thread first.");
        return current;
      }
      const threadId = ThreadId.make(workspace.threadId);
      yield* SubscriptionRef.set(state, { threadId, phase: "starting" });
      return yield* Effect.gen(function* () {
        yield* recover;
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
            pluginSource: Path.resolve(__dirname, "../../studio-plugin/Companion.lua"),
            desktop: process.env["HEPHAISTOS_STUDIO_HIDDEN"] === "1" ? "hidden" : "user",
          }),
        );
        current = session;
        yield* active.open;
        yield* SubscriptionRef.set(state, {
          threadId,
          phase: "ready",
          pid: session.studio.pid,
          port: session.rojo.port,
          version: session.companionVersion,
        });
        return session;
      }).pipe(Effect.onError(() => SubscriptionRef.set(state, null)));
    },
    Effect.uninterruptible,
    guard.withPermits(1),
  );

  const close = Effect.fn("StudioHost.close")(
    function* (threadId: string | undefined) {
      const session = current;
      if (!session) return yield* Effect.void;
      if (threadId && threadId !== session.threadId)
        return yield* problem("Studio belongs to a different thread.");
      return yield* retire(session);
    },
    Effect.uninterruptible,
    guard.withPermits(1),
  );
  yield* Effect.addFinalizer(() => close(undefined).pipe(report));
  yield* active.await.pipe(
    Effect.andThen(Effect.sleep("2 seconds")),
    Effect.andThen(checkExit.pipe(Effect.uninterruptible, guard.withPermits(1), report)),
    Effect.forever,
    Effect.forkScoped,
  );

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
  return { tools, acquire, close, watch: SubscriptionRef.changes(state) };
});
