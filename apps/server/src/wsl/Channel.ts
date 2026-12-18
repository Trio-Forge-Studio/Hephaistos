import { randomUUID } from "node:crypto";
import * as Schema from "effect/Schema";
import { WslError } from "./Setup.ts";

export const inLinuxEngine = process.platform === "linux" && process.env.ROFOUNDRY_WSL === "1";
const uuid = Schema.String.check(Schema.isUUID());
export const HostRequest = Schema.Struct({
  type: Schema.Literal("host"),
  id: uuid,
  method: Schema.Literals([
    "blender",
    "browse",
    "cancelBlender",
    "open",
    "close",
    "sync",
    "state",
    "plugin",
    "repair",
    "panel",
    "query",
    "logs",
    "run",
    "screenshot",
    "play",
    "playResult",
    "fingerprint",
    "confirmPart",
    "captureClient",
    "capturePart",
  ]),
  thread: Schema.optionalKey(uuid),
  session: Schema.optionalKey(uuid),
  args: Schema.Array(Schema.Unknown),
});
export type HostRequest = typeof HostRequest.Type;
const isReply = Schema.is(
  Schema.Struct({
    type: Schema.Literal("hostReply"),
    id: uuid,
    error: Schema.optionalKey(Schema.String),
    value: Schema.optionalKey(Schema.Unknown),
  }),
);

const pending = new Map<
  string,
  { resolve: (value: unknown) => void; reject: (reason: Error) => void }
>();
if (inLinuxEngine) {
  process.on("message", (message: unknown) => {
    if (!isReply(message)) return;
    const job = pending.get(message.id);
    if (message.error) job?.reject(new WslError({ message: message.error }));
    else job?.resolve(message.value);
  });
  process.once("disconnect", () => {
    for (const job of pending.values())
      job.reject(new WslError({ message: "Windows disconnected." }));
  });
}

export async function host<T>(
  schema: Schema.Codec<T, unknown>,
  method: HostRequest["method"],
  args: readonly unknown[] = [],
  thread?: string,
  session?: string,
  signal?: AbortSignal,
) {
  if (!process.send || !process.connected || !inLinuxEngine)
    throw new WslError({ message: "Windows host unavailable." });
  signal?.throwIfAborted();
  const id = randomUUID();
  const job = Promise.withResolvers<unknown>();
  pending.set(id, job);
  const timeout = setTimeout(
    () => job.reject(new WslError({ message: "Windows timed out during " + method + "." })),
    method === "open" ? 480000 : 60000,
  );
  const cancel = () => {
    if (method === "blender" && process.connected)
      process.send?.(
        { type: "host", id: randomUUID(), method: "cancelBlender", args: [id] },
        () => {},
      );
    job.reject(new WslError({ message: "Blender generation was cancelled." }));
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    process.send({ type: "host", id, method, args, thread, session }, (err) => {
      if (err) job.reject(err);
    });
    return Schema.decodeUnknownSync(schema)(await job.promise);
  } finally {
    signal?.removeEventListener("abort", cancel);
    clearTimeout(timeout);
    pending.delete(id);
  }
}
