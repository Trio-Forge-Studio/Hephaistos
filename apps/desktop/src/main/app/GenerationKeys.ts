import type { ChildProcess } from "node:child_process";
import { join } from "node:path";
import {
  type ApiKeySettings,
  type ApiKeyStatus,
  GenerationKeyRequest,
  type GenerationKeyReply,
  type GenerationProvider,
  type KeySource,
  type ProjectId,
} from "@hephaistos/contracts/ipc";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { keySlot, type KeyError } from "./EncryptedKeys.ts";

function slot(home: string, provider: GenerationProvider, projectId: ProjectId | null) {
  return keySlot(join(home, "generation-keys"), JSON.stringify([provider, projectId]));
}

export const settings = Effect.fnUntraced(
  function* (home: string, { projectId, change }: ApiKeySettings) {
    if (change) {
      const key = slot(home, change.provider, projectId);
      yield* change.apiKey === null ? key.remove : key.write(change.apiKey);
    }
    const source = Effect.fnUntraced(function* (
      provider: GenerationProvider,
    ): Effect.fn.Return<KeySource, KeyError> {
      if (projectId && (yield* slot(home, provider, projectId).exists)) return "override";
      return (yield* slot(home, provider, null).exists) ? "default" : "missing";
    });
    const sources = yield* Effect.all({
      openai: source("openai"),
      elevenlabs: source("elevenlabs"),
      meshy: source("meshy"),
    });
    return { ok: true, sources } satisfies ApiKeyStatus;
  },
  Effect.orElseSucceed(() => ({ ok: false }) as const),
);

export const resolveKey = Effect.fnUntraced(function* (
  home: string,
  projectId: ProjectId,
  provider: GenerationProvider,
) {
  const override = yield* slot(home, provider, projectId).read;
  return override ?? (yield* slot(home, provider, null).read);
});

const isRequest = Schema.is(GenerationKeyRequest);
export function serveKeys(child: ChildProcess, home: string) {
  const receive = (message: unknown) => {
    if (!isRequest(message) || !child.connected) return;
    const { nonce, projectId, provider } = message;
    Effect.runFork(
      resolveKey(home, projectId, provider).pipe(
        Effect.match({
          onSuccess: (apiKey) => ({ ok: true, apiKey }) as const,
          onFailure: () => ({ ok: false }) as const,
        }),
        Effect.map((result) => {
          if (child.connected)
            child.send(
              {
                type: "generation-key-result",
                nonce,
                result,
              } satisfies typeof GenerationKeyReply.Type,
              () => {},
            );
        }),
      ),
    );
  };
  return Effect.acquireRelease(
    Effect.sync(() => child.on("message", receive)),
    () => Effect.sync(() => child.off("message", receive)),
  );
}
