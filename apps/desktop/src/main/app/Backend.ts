import * as ChildProcess from "node:child_process";

import { Connection } from "@hephaistos/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import { AppPaths } from "./AppPaths.ts";

export class ServerError extends Schema.TaggedError<ServerError>()("ServerError", {
  reason: Schema.String,
}) {
  override get message() {
    return `Local server failed: ${this.reason}`;
  }
}

const launch = Effect.fn("Backend.launch")(function* () {
  const paths = yield* AppPaths;
  const ready = yield* Deferred.make<unknown>();
  const stopped = yield* Deferred.make<string>();
  const exit = Deferred.await(stopped);
  const failed = Effect.flatMap(exit, (reason) => Effect.fail(new ServerError({ reason })));

  const server = yield* Effect.acquireRelease(
    Effect.try({
      try: () => {
        const child = ChildProcess.fork(paths.serverPath, [], {
          execPath: process.execPath,
          execArgv: [],
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", HEPHAISTOS_HOME: paths.dataDirectory },
          windowsHide: true,
        });
        child.once("message", (value) => Deferred.doneUnsafe(ready, Effect.succeed(value)));
        child.once("error", (error) => Deferred.doneUnsafe(stopped, Effect.succeed(error.message)));
        child.once("exit", (code, signal) =>
          Deferred.doneUnsafe(stopped, Effect.succeed(`exited with ${signal ?? code}`)),
        );
        return child;
      },
      catch: (cause) => new ServerError({ reason: String(cause) }),
    }),
    (child) =>
      Effect.gen(function* () {
        if (child.connected) child.disconnect();
        yield* exit.pipe(
          Effect.timeoutOrElse({
            duration: "5 seconds",
            orElse: () => Effect.sync(() => child.kill("SIGKILL")),
          }),
        );
      }),
  );

  const connection = yield* Deferred.await(ready).pipe(
    Effect.raceFirst(failed),
    Effect.timeoutOrElse({
      duration: "20 seconds",
      orElse: () => Effect.fail(new ServerError({ reason: "startup timed out" })),
    }),
    Effect.flatMap(Schema.decodeUnknownEffect(Connection)),
    Effect.catchTag("SchemaError", () =>
      Effect.fail(new ServerError({ reason: "invalid startup message" })),
    ),
  );
  if (server.pid === undefined) return yield* new ServerError({ reason: "missing process id" });
  return { connection, failed, pid: server.pid };
});

export const supervise = <A, E, R>(
  use: (connection: Connection, pid: number) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E | ServerError, Exclude<R, Scope.Scope> | AppPaths> =>
  Effect.gen(function* () {
    const server = yield* launch();
    return yield* use(server.connection, server.pid).pipe(Effect.raceFirst(server.failed));
  }).pipe(
    Effect.scoped,
    Effect.retry({ times: 1, while: (error) => error instanceof ServerError }),
  );
