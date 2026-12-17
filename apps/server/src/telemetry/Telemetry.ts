import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { TelemetryError } from "@rofoundry/contracts";
import { Diagnostics } from "@rofoundry/contracts/diagnostics";
import { releaseChannel } from "@rofoundry/contracts/release";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import { exportEnabled } from "./config.ts";
import { makeExporter } from "./exporter.ts";

export class Telemetry extends Context.Service<
  Telemetry,
  {
    readonly setting: Effect.Effect<boolean>;
    readonly set: (enabled: boolean) => Effect.Effect<void, TelemetryError>;
  }
>()("@rofoundry/server/Telemetry") {
  static readonly layer = (home: string | undefined, origin: string | null) =>
    Layer.effect(
      Telemetry,
      Effect.gen(function* () {
        const file = home && join(home, "telemetry-enabled");
        let setting = file
          ? yield* Effect.promise(() =>
              readFile(file, "utf8").then(
                (value) => value === "true",
                (error: NodeJS.ErrnoException) => error.code === "ENOENT",
              ),
            )
          : false;
        const diagnostics = yield* Effect.serviceOption(Diagnostics);
        const platform = process.platform;
        const exporter =
          origin &&
          Option.isSome(diagnostics) &&
          (platform === "win32" || platform === "darwin" || platform === "linux")
            ? yield* Effect.acquireRelease(
                Effect.sync(() => makeExporter(origin, platform)),
                (instance) => Effect.promise(() => instance.close()),
              )
            : undefined;
        const update = (value: boolean) => {
          setting = value;
          exporter?.setEnabled(exportEnabled(origin, releaseChannel, process.env, value));
        };
        update(setting);
        if (exporter && Option.isSome(diagnostics)) yield* diagnostics.value.attach(exporter.offer);
        const lock = yield* Semaphore.make(1);
        return Telemetry.of({
          setting: Effect.sync(() => setting),
          set: (value) =>
            lock.withPermits(1)(
              Effect.gen(function* () {
                if (!value) update(false);
                if (!file) return yield* new TelemetryError({});
                yield* Effect.tryPromise({
                  try: () => writeFile(file, String(value)),
                  catch: () => new TelemetryError({}),
                });
                if (value) update(true);
                return undefined;
              }).pipe(Effect.uninterruptible),
            ),
        });
      }),
    );
}
