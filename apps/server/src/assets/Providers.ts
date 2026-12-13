import type { AssetGenerator } from "@hephaistos/contracts";
import { problem } from "../threads/Conversation.ts";
import { localAudio, elevenLabsAudio } from "./Audio.ts";
import { chatGPTImage, localImage, openAIImage } from "./Images.ts";
import { blenderModel, meshyModel } from "./Models.ts";
import type { Input, Output } from "./Generate.ts";

export async function generate(
  generator: AssetGenerator,
  input: Input,
  signal: AbortSignal,
): Promise<Output> {
  const { kind } = input;
  if (kind === "model") {
    if (generator === "blender") return blenderModel(input, signal);
    if (generator === "meshy") return meshyModel(input, signal);
  } else if (kind === "sound" || kind === "music") {
    if (generator === "local") return localAudio(input, signal);
    if (generator === "elevenlabs") return elevenLabsAudio(input, signal);
  } else {
    if (generator === "local") return localImage(input, signal);
    if (generator === "chatgpt") return chatGPTImage(input, signal);
    if (generator === "openai") return openAIImage(input, signal);
  }
  throw problem("Choose a generator that supports this asset type.");
}
