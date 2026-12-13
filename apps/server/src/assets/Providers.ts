import type { AssetGenerator, ProjectId } from "@hephaistos/contracts";
import { generationKey } from "./GenerationKeys.ts";
import { problem } from "../threads/Conversation.ts";
import { inLinuxEngine } from "../wsl/Channel.ts";
import { linuxBlender } from "../wsl/LinuxBlender.ts";
import { elevenLabsAudio } from "./Audio.ts";
import { chatGPTImage, localImage, openAIImage } from "./Images.ts";
import { blenderModel } from "./Models.ts";
import type { Input, Output } from "./Generate.ts";

export async function generate(
  generator: AssetGenerator,
  { projectId, ...input }: Input & { projectId: ProjectId },
  signal: AbortSignal,
): Promise<Output> {
  const { kind } = input;
  if (kind === "model") {
    if (input.reference) throw problem("Blender model generation requires a text prompt alone.");
    if (generator === "blender")
      return inLinuxEngine
        ? linuxBlender(input, signal)
        : blenderModel({ type: "preset", prompt: input.prompt, seed: input.seed }, signal);
  } else if (kind === "sound" || kind === "music") {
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
