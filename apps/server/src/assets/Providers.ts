import type { AssetGenerator, ProjectId, TextModel } from "@hephaistos/contracts";
import { generationKey } from "./GenerationKeys.ts";
import { problem } from "../threads/Conversation.ts";
import { inLinuxEngine } from "../wsl/Channel.ts";
import { linuxBlender } from "../wsl/LinuxBlender.ts";
import { elevenLabsAudio } from "./Audio.ts";
import { chatGPTImage, localImage, openAIImage } from "./Images.ts";
import { agentModel } from "./Script.ts";
import { blenderModel } from "./Models.ts";
import type { Input, Output } from "./Generate.ts";

export type GenerationInput = Input & {
  projectId: ProjectId;
  agent?: { cwd: string; model: TextModel };
};

export async function generate(
  generator: AssetGenerator,
  { projectId, agent, ...input }: GenerationInput,
  signal: AbortSignal,
): Promise<Output> {
  const { kind } = input;
  if (kind === "model") {
    if (input.reference) throw problem("Blender model generation requires a text prompt alone.");
    const render = inLinuxEngine ? linuxBlender : blenderModel;
    if (generator === "agent" && agent) return agentModel(input, agent, render, signal);
    if (generator === "blender")
      return render({ type: "preset", prompt: input.prompt, seed: input.seed }, signal);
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
