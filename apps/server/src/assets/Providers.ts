import type { AssetGenerator, ProjectId } from "@hephaistos/contracts";
import { generationKey } from "./GenerationKeys.ts";
import { problem } from "../threads/Conversation.ts";
import { localAudio, elevenLabsAudio } from "./Audio.ts";
import { chatGPTImage, localImage, openAIImage } from "./Images.ts";
import { blenderModel, meshyModel } from "./Models.ts";
import type { Input, Output } from "./Generate.ts";

export async function generate(
  generator: AssetGenerator,
  { projectId, ...input }: Input & { projectId: ProjectId },
  signal: AbortSignal,
): Promise<Output> {
  const { kind } = input;
  if (kind === "model") {
    if (generator === "blender") return blenderModel(input, signal);
    if (generator === "meshy")
      return meshyModel(await generationKey(projectId, generator, signal), input, signal);
  } else if (kind === "sound" || kind === "music") {
    if (generator === "local") return localAudio(input, signal);
    if (generator === "elevenlabs")
      return elevenLabsAudio(await generationKey(projectId, generator, signal), input, signal);
  } else {
    if (generator === "local") return localImage(input, signal);
    if (generator === "chatgpt") return chatGPTImage(input, signal);
    if (generator === "openai")
      return openAIImage(await generationKey(projectId, generator, signal), input, signal);
  }
  throw problem("Choose a generator that supports this asset type.");
}
