import { releaseChannel, releaseResourceAttributes } from "@rofoundry/contracts/release";
import { launchLinux, linuxLauncher } from "./wsl/Launcher.ts";
import { WslError } from "./wsl/Setup.ts";
import * as Path from "node:path";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { ProjectError } from "@rofoundry/contracts";
import { Diagnostics, log, logFailure } from "@rofoundry/contracts/diagnostics";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { StudioError } from "./studio/Companion.ts";
import { bundledPlugin, installPlugin } from "./studio/Plugin.ts";
import { prepare } from "./toolchain/Toolchain.ts";
import * as Server from "./Server.ts";

const services = Layer.unwrap(
  Effect.gen(function* () {
    const home = yield* Config.NonEmptyString("ROFOUNDRY_HOME");
    if (process.platform === "win32") {
      yield* Effect.tryPromise({
        try: () => installPlugin(bundledPlugin(), process.env),
        catch: () => new StudioError({ message: "Studio plugin installation failed" }),
      }).pipe(Effect.catch(() => log("studio.maintenanceFailed")));
    }
    return Server.layer(
      home,
      Path.resolve(__dirname, "../drizzle"),
      {
        template: Path.resolve(__dirname, "../../../packages/game-template/template"),
        prepare: (folder) =>
          prepare(home, folder).pipe(
            Effect.mapError((cause) => new ProjectError({ reason: cause.message })),
          ),
      },
      Path.resolve(__dirname, "speechWorker.cjs"),
    );
  }),
);

const program = Effect.gen(function* () {
  const connection = yield* Layer.build(services).pipe(
    Effect.flatMap((context) => Server.listen.pipe(Effect.provide(context))),
    Effect.tap(() => log("server.listening")),
    Effect.withSpan("Server.start", { attributes: releaseResourceAttributes(releaseChannel) }),
  );
  yield* Effect.callback<void>((resume) => {
    if (!process.send) return resume(Effect.die("Missing launcher IPC"));
    const stop = () => resume(Effect.void);
    if (!process.connected) return stop();
    process.once("disconnect", stop);
    process.send(connection, (error) => {
      if (!error) return;
      if ("code" in error && error.code === "EPIPE") return stop();
      resume(Effect.die(error));
    });
    return Effect.sync(() => process.removeListener("disconnect", stop));
  });
  yield* log("server.disconnected");
});

const distro = process.env.ROFOUNDRY_WSL_DISTRO;
const startLinux = Effect.gen(function* () {
  const home = yield* Config.NonEmptyString("ROFOUNDRY_HOME");
  yield* Effect.tryPromise({
    try: () => launchLinux(distro ?? "", home, Path.resolve(__dirname, "../../..")),
    catch: (cause) =>
      cause instanceof WslError
        ? cause
        : new WslError({ message: "Could not start the Linux server." }),
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        if (process.connected)
          process.send?.({ wslError: error.message }, () => process.disconnect());
      }),
    ),
  );
});
if (process.platform === "linux" && process.argv[2] === "--wsl-launch" && process.argv[3])
  linuxLauncher(process.argv[3]);
else
  (process.platform === "win32" && distro ? startLinux : program).pipe(
    Effect.scoped,
    Effect.tapCause(logFailure("server.failed")),
    Effect.provide(Diagnostics.layer),
    NodeRuntime.runMain({ disableErrorReporting: true }),
  );
