import { AssetName } from "@hephaistos/contracts";
import * as Schema from "effect/Schema";
import type { Input, Output } from "../assets/Generate.ts";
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

export async function linuxBlender(input: Input, signal: AbortSignal): Promise<Output> {
  const { prompt, seed, reference } = input;
  if (signal.aborted) throw problem("Blender generation was cancelled.");
  if (reference) throw problem("Blender model generation requires a text prompt alone.");
  const output = await host(blenderOutput, "blender", [{ prompt, seed }]).catch(
    (error: unknown) => {
      throw problem(
        error instanceof WslError ? error.message : "Blender could not generate the model files.",
      );
    },
  );
  if (signal.aborted) throw problem("Blender generation was cancelled.");
  return { ...output, bytes: Buffer.from(output.bytes, "base64") };
}
