import type { ChildProcess } from "node:child_process";
import { join } from "node:path";
import { CloudSessionRequest, type CloudSessionReply } from "@rofoundry/contracts/ipc";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { keySlot } from "./EncryptedKeys.ts";

// One slot per cloud origin, so a staging build never sends its token to production.
const slot = (home: string, origin: string) => keySlot(join(home, "cloud-session"), origin);

export const sessionAction = (home: string, request: CloudSessionRequest) => {
  const key = slot(home, request.origin);
  if (request.action === "read") return key.read;
  const saved = request.action === "write" && request.token ? key.write(request.token) : key.remove;
  return saved.pipe(Effect.as(null));
};

const isRequest = Schema.is(CloudSessionRequest);
export function serveCloudSession(child: ChildProcess, home: string) {
  const receive = (message: unknown) => {
    if (!isRequest(message) || !child.connected) return;
    Effect.runFork(
      sessionAction(home, message).pipe(
        Effect.match({
          onSuccess: (token) => ({ ok: true, token: token ?? null }) as const,
          onFailure: () => ({ ok: false }) as const,
        }),
        Effect.map((result) => {
          if (child.connected)
            child.send(
              {
                type: "cloud-session-result",
                nonce: message.nonce,
                result,
              } satisfies CloudSessionReply,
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
