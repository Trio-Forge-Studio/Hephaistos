import * as ChildProcess from "node:child_process";
import { randomUUID } from "node:crypto";

import { log } from "@rofoundry/contracts/diagnostics";
import {
  AssetUploadReply,
  Connection,
  PublishReply,
  type AssetUploadInput,
  type AssetUploadResult,
  type PublishInput,
  type PublishResult,
} from "@rofoundry/contracts/ipc";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import { AppPaths } from "./AppPaths.ts";
import { serveCloudSession } from "./CloudSession.ts";
import { serveKeys } from "./GenerationKeys.ts";

export class ServerError extends Schema.TaggedError<ServerError>()("ServerError", {
  reason: Schema.String,
}) {
  override get message() {
    return `Local server failed: ${this.reason}`;
  }
}

export type Server = {
  readonly pid: number;
  readonly connection: Connection;
  readonly publish: (input: PublishInput) => Effect.Effect<PublishResult>;
  readonly uploadAsset: (input: AssetUploadInput) => Effect.Effect<AssetUploadResult>;
};

const forward =
  <Input, Result>(
    child: ChildProcess.ChildProcess,
    type: string,
    isReply: (value: unknown) => value is { readonly nonce: string; readonly result: Result },
    disconnected: (input: Input) => Result,
  ) =>
  (input: Input): Effect.Effect<Result> =>
    Effect.suspend(() => {
      const unavailable = disconnected(input);
      if (!child.connected) return Effect.succeed(unavailable);
      const nonce = randomUUID();
      const reply = Deferred.makeUnsafe<Result>();
      const disconnect = () => Deferred.doneUnsafe(reply, Effect.succeed(unavailable));
      const receive = (value: unknown) => {
        if (isReply(value) && value.nonce === nonce)
          Deferred.doneUnsafe(reply, Effect.succeed(value.result));
      };
      return Effect.try({
        try: () => {
          child.on("message", receive);
          child.once("disconnect", disconnect);
          child.send({ type, nonce, input }, (error) => {
            if (error) disconnect();
          });
        },
        catch: () => unavailable,
      }).pipe(
        Effect.andThen(Deferred.await(reply)),
        Effect.catch(Effect.succeed),
        Effect.ensuring(
          Effect.sync(() => {
            child.off("message", receive);
            child.off("disconnect", disconnect);
          }),
        ),
      );
    });

const launch = Effect.fn("Backend.launch")(function* (distro: string | null) {
  const paths = yield* AppPaths;
  const message = yield* Deferred.make<unknown>();
  const stopped = yield* Deferred.make<string>();
  const exit = Deferred.await(stopped);
  const failed = Effect.flatMap(exit, (reason) => Effect.fail(new ServerError({ reason })));

  const server = yield* Effect.acquireRelease(
    Effect.try({
      try: () => {
        const child = ChildProcess.fork(paths.serverPath, [], {
          execPath: process.execPath,
          execArgv: [],
          env: {
            ...process.env,
            ELECTRON_RUN_AS_NODE: "1",
            ROFOUNDRY_HOME: paths.dataDirectory,
            ROFOUNDRY_WSL_DISTRO: distro ?? "",
          },
          windowsHide: true,
        });
        child.once("message", (value) => Deferred.doneUnsafe(message, Effect.succeed(value)));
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

  const { pid } = server;
  if (pid === undefined) return yield* new ServerError({ reason: "missing process id" });
  yield* serveKeys(server, paths.dataDirectory);
  yield* serveCloudSession(server, paths.dataDirectory);
  const handshake = yield* Deferred.await(message).pipe(
    Effect.raceFirst(failed),
    Effect.timeoutOrElse({
      duration: distro ? "9 minutes" : "20 seconds",
      orElse: () => Effect.fail(new ServerError({ reason: "startup timed out" })),
    }),
    Effect.flatMap((value) =>
      Schema.is(Schema.Struct({ wslError: Schema.String }))(value)
        ? Effect.fail(new ServerError({ reason: value.wslError }))
        : Schema.decodeUnknownEffect(Connection)(value).pipe(
            Effect.mapError(() => new ServerError({ reason: "invalid startup message" })),
          ),
    ),
    Effect.map((connection): Server => ({
      connection,
      pid,
      publish: forward(server, "publish", Schema.is(PublishReply), (input: PublishInput) => ({
        ok: false,
        message: "The server disconnected. Check " + input.target + " before retrying.",
      })),
      uploadAsset: forward<AssetUploadInput, AssetUploadResult>(
        server,
        "upload-asset",
        Schema.is(AssetUploadReply),
        () => ({
          ok: false,
          message: "The server disconnected. Check Roblox before retrying the asset upload.",
        }),
      ),
    })),
    Effect.tap(() => log("backend.ready")),
    Effect.withSpan("Backend.handshake"),
    Effect.forkScoped,
  );
  const ready = Fiber.join(handshake);
  return { ready, failed: Effect.andThen(ready, failed) };
});

export const supervise = <A, E, R>(
  use: (ready: Effect.Effect<Server, ServerError>) => Effect.Effect<A, E, R>,
  distro: string | null = null,
): Effect.Effect<A, E | ServerError, Exclude<R, Scope.Scope> | AppPaths> =>
  Effect.gen(function* () {
    const { ready, failed } = yield* launch(distro);
    return yield* use(ready).pipe(Effect.raceFirst(failed));
  }).pipe(
    Effect.scoped,
    Effect.tapErrorTag("ServerError", () => log("backend.failed")),
    Effect.retry({ times: distro ? 0 : 1, while: (error) => error instanceof ServerError }),
  );
