import { join } from "node:path";
import { SpeechError } from "@rofoundry/contracts";
import * as Effect from "effect/Effect";
import { RuntimeError, runtimePackage, windowsPackages } from "../toolchain/Runtime.ts";

const home = process.env.ROFOUNDRY_HOME;
const native =
  home && windowsPackages ? runtimePackage(home, "speech", windowsPackages.speech) : undefined;

export const speechLibrary: Effect.Effect<string | undefined, SpeechError> = native
  ? Effect.tryPromise({
      try: (signal) => native.ensure(signal).then((folder) => join(folder, "transcribe.dll")),
      catch: (cause) =>
        new SpeechError({
          reason: "download",
          detail:
            cause instanceof RuntimeError
              ? cause.message
              : "Could not install the dictation engine.",
        }),
    })
  : Effect.undefined;
