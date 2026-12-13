import { randomUUID } from "node:crypto";
import process from "node:process";
import {
  GenerationKeyReply,
  type GenerationKeyRequest,
  type GenerationProvider,
  type ProjectId,
} from "@hephaistos/contracts/ipc";
import * as Schema from "effect/Schema";
import { problem } from "../threads/Conversation.ts";

const reply = Schema.is(GenerationKeyReply);
export async function generationKey(
  projectId: ProjectId,
  provider: GenerationProvider,
  signal: AbortSignal,
) {
  const request = {
    type: "generation-key",
    nonce: randomUUID(),
    projectId,
    provider,
  } satisfies typeof GenerationKeyRequest.Type;
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const unavailable = () =>
    reject(
      problem(
        "Could not read the saved API key. Check Settings → Connectors and the project override.",
      ),
    );
  const receive = (message: unknown) => {
    if (!reply(message) || message.nonce !== request.nonce) return;
    if (!message.result.ok) unavailable();
    else resolve(message.result.apiKey ?? "");
  };
  const cancel = () => reject(problem("Generation was cancelled."));
  if (signal.aborted) throw problem("Generation was cancelled.");
  if (!process.connected || !process.send)
    throw problem("Open the desktop app to use saved API keys.");
  const timeout = setTimeout(unavailable, 10000);
  try {
    signal.addEventListener("abort", cancel, { once: true });
    process.on("message", receive);
    process.once("disconnect", unavailable);
    process.send(request, (error) => {
      if (error) unavailable();
    });
    return await promise;
  } finally {
    clearTimeout(timeout);
    process.off("message", receive);
    process.off("disconnect", unavailable);
    signal.removeEventListener("abort", cancel);
  }
}
