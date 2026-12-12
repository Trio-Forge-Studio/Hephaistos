import * as ChildProcess from "node:child_process";
import { randomUUID } from "node:crypto";

import {
  Connection,
  PublishReply,
  type StagingInput,
  type StagingResult,
} from "@hephaistos/contracts";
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

export type Publish = (input: StagingInput) => Effect.Effect<StagingResult>;
const forward =
  (child: ChildProcess.ChildProcess): Publish =>
  (input) =>
    Effect.callback<StagingResult>((resume) => {
      const nonce = randomUUID();
      const unavailable = () =>
        resume(
          Effect.succeed({
            ok: false,
            message: "The server disconnected. Check staging before retrying.",
          }),
        );
      const receive = (value: unknown) => {
        if (Schema.is(PublishReply)(value) && value.nonce === nonce)
          resume(Effect.succeed(value.result));
      };
      if (!child.connected) return unavailable();
      child.on("message", receive);
      child.once("disconnect", unavailable);
      child.send({ type: "publish", nonce, input }, (error) => {
        if (error) unavailable();
      });
      return Effect.sync(() => {
        child.off("message", receive);
        child.off("disconnect", unavailable);
      });
    });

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
            duration: "45 seconds",
            orElse: () => Effect.sync(() => child.kill("SIGKILL")),
          }),
        );
      }),
  );

  const connection = Deferred.await(ready).pipe(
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
  return { connection, failed, pid: server.pid, publish: forward(server) };
});

export const supervise = <A, E, R>(
  use: (
    connection: Effect.Effect<Connection, ServerError>,
    pid: number,
    publish: Publish,
  ) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E | ServerError, Exclude<R, Scope.Scope> | AppPaths> =>
  Effect.gen(function* () {
    const server = yield* launch();
    return yield* use(server.connection, server.pid, server.publish).pipe(
      Effect.raceFirst(server.failed),
    );
  }).pipe(
    Effect.scoped,
    Effect.retry({ times: 1, while: (error) => error instanceof ServerError }),
  );
