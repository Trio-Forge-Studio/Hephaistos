import { AssetName } from "@hephaistos/contracts";
import * as Schema from "effect/Schema";
import type { BlenderJob } from "../assets/Script.ts";
import type { Output } from "../assets/Generate.ts";
import { problem } from "../threads/Conversation.ts";
import { host } from "./Channel.ts";
import { WslError } from "./Setup.ts";

const blenderOutput = Schema.Struct({
  bytes: Schema.NonEmptyString.check(Schema.isBase64()),
  mime: Schema.Literal("model/fbx"),
  preview: Schema.NonEmptyString,
  model: Schema.NonEmptyString,
  name: AssetName,
});

export async function linuxBlender(job: BlenderJob, signal: AbortSignal): Promise<Output> {
  if (signal.aborted) throw problem("Blender generation was cancelled.");
  const output = await host(blenderOutput, "blender", [job], undefined, undefined, signal).catch(
    (error: unknown) => {
      throw problem(
        error instanceof WslError ? error.message : "Blender could not generate the model files.",
      );
    },
  );
  if (signal.aborted) throw problem("Blender generation was cancelled.");
  return { ...output, bytes: Buffer.from(output.bytes, "base64") };
}
