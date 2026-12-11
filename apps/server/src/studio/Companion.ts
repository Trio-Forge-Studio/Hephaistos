import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import * as Schema from "effect/Schema";

export class StudioError extends Schema.TaggedError<StudioError>()("StudioError", {
  message: Schema.String,
}) {}

export interface StudioQuery {
  readonly path: readonly string[];
  readonly properties?: readonly string[];
}

const Instance = Schema.Struct({ name: Schema.String, className: Schema.String });
const Result = Schema.Struct({
  ...Instance.fields,
  children: Schema.Array(Instance),
  properties: Schema.Record(Schema.String, Schema.String),
});
export type StudioResult = typeof Result.Type;

const pair = Schema.is(
  Schema.Struct({ version: Schema.Literal("1.0.0"), sessionId: Schema.String }),
);
const reply = Schema.is(
  Schema.Struct({ id: Schema.String, ok: Schema.Boolean, result: Schema.Unknown }),
);

export async function listenCompanion(matches: (id: string) => boolean, timeout = 10000) {
  const secret = randomBytes(32).toString("hex");
  const token = randomBytes(32).toString("hex");
  const ready = Promise.withResolvers<string>();
  let paired = false;
  let expired = false;
  let closed = false;
  const pending = new Map<
    string,
    {
      request: StudioQuery;
      sent: boolean;
      resolve: (value: StudioResult) => void;
      reject: (error: StudioError) => void;
    }
  >();

  const server = createServer((req, res) => {
    const reject = (status: number) => res.writeHead(status).end();
    const pairing = req.url === "/pair";
    if (
      req.method !== "POST" ||
      closed ||
      (pairing ? paired : !paired || req.url !== "/poll") ||
      req.headers["x-hephaistos"] !== (pairing ? secret : token)
    ) {
      reject(403);
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= 1024 * 1024) chunks.push(chunk);
    });
    req.on("end", () => {
      if (size > 1024 * 1024) return reject(413);
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString());
      } catch {
        return reject(400);
      }
      res.setHeader("Content-Type", "application/json");
      if (pairing) {
        if (expired || paired || closed || !pair(body) || !matches(body.sessionId))
          return reject(403);
        paired = true;
        ready.resolve(body.sessionId);
        return res.end(JSON.stringify({ token }));
      }
      if (reply(body)) {
        const job = pending.get(body.id);
        if (job?.sent) {
          pending.delete(body.id);
          if (!body.ok || !Schema.is(Result)(body.result)) {
            job.reject(
              new StudioError({
                message: typeof body.result === "string" ? body.result : "Invalid companion result",
              }),
            );
          } else job.resolve(body.result);
        }
      }
      for (const [id, job] of pending) {
        if (job.sent) continue;
        job.sent = true;
        return res.end(
          JSON.stringify({
            kind: "query",
            id,
            path: job.request.path,
            properties: job.request.properties ?? [],
          }),
        );
      }
      return res.end("{}");
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new StudioError({ message: "Missing companion port" });
  return {
    endpoint: "http://127.0.0.1:" + address.port,
    secret,
    async wait() {
      const timer = setTimeout(() => {
        expired = true;
        ready.resolve("");
      }, timeout);
      const id = await ready.promise;
      clearTimeout(timer);
      if (!id || closed)
        throw new StudioError({ message: "Companion unavailable. Check Studio localhost access." });
      return id;
    },
    async query(request: StudioQuery) {
      if (!paired || closed) throw new StudioError({ message: "Companion is offline" });
      const id = randomUUID();
      const job = Promise.withResolvers<StudioResult>();
      pending.set(id, { ...job, request, sent: false });
      const timer = setTimeout(
        () => job.reject(new StudioError({ message: "Studio query timed out" })),
        timeout,
      );
      try {
        return await job.promise;
      } finally {
        clearTimeout(timer);
        pending.delete(id);
      }
    },
    close() {
      closed = true;
      ready.resolve("");
      for (const job of pending.values()) job.reject(new StudioError({ message: "Studio closed" }));
      pending.clear();
      server.close();
      server.closeAllConnections();
    },
  };
}
