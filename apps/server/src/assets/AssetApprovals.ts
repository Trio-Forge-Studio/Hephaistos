import process from "node:process";
import type { ThreadError } from "@hephaistos/contracts";
import {
  AssetUploadCommand,
  type AssetUploadInput,
  type AssetUploadResult,
} from "@hephaistos/contracts/ipc";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";

const failed = (message: string): AssetUploadResult => ({ ok: false, message });

export const listenAssetUploads = Effect.fn("AssetApprovals.listen")(function* (
  upload: (input: AssetUploadInput) => Effect.Effect<string, ThreadError>,
) {
  if (!process.send) return;
  const commands = yield* Queue.unbounded<typeof AssetUploadCommand.Type>();
  const decodeCommand = Schema.decodeUnknownOption(AssetUploadCommand);
  const onCommand = (message: unknown) => {
    const command = decodeCommand(message);
    if (Option.isSome(command)) Queue.offerUnsafe(commands, command.value);
  };
  yield* Effect.acquireRelease(
    Effect.sync(() => process.on("message", onCommand)),
    () => Effect.sync(() => process.off("message", onCommand)),
  );
  yield* Effect.forkScoped(
    Effect.forever(
      Effect.gen(function* () {
        const { nonce, input } = yield* Queue.take(commands);
        if (!process.connected) return;
        const result = input.apiKey
          ? yield* Effect.suspend(() => upload(input)).pipe(
              Effect.map((robloxId): AssetUploadResult => ({ ok: true, robloxId })),
              Effect.catch((error) =>
                Effect.succeed(failed(error.message.replaceAll(input.apiKey, "[redacted]"))),
              ),
              Effect.catchDefect(() =>
                Effect.succeed(failed("The asset upload failed. Check Roblox before retrying.")),
              ),
            )
          : failed("Enter an Open Cloud key before uploading the asset.");
        if (process.connected)
          process.send?.({ type: "asset-upload-result", nonce, result }, () => {});
      }),
    ),
  );
});
