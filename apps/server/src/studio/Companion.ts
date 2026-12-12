import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import * as Schema from "effect/Schema";
import { Pixels, encodePng } from "./Screenshot.ts";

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

const Output = Schema.Struct({ output: Schema.String });
const Logs = Schema.Array(
  Schema.Struct({ message: Schema.String, messageType: Schema.String, timestamp: Schema.Finite }),
);
type Command =
  | { kind: "query"; path: readonly string[]; properties: readonly string[] }
  | { kind: "run"; code: string }
  | { kind: "logs"; limit: number }
  | { kind: "capturePart"; name: string; nonce: string; properties: readonly string[] }
  | { kind: "confirmPart"; nonce: string; finish: boolean }
  | { kind: "screenshot" };

export const companionVersion = "1.4.0";

interface Launch {
  sessionId: string;
  key: string;
}

export function readLaunch(marker: string, rojoPort: number): Launch {
  const sessionId = /m:SetAttribute\("SessionId","([\w-]+)"\);/.exec(marker)?.[1];
  const key = /m:SetAttribute\("ReadyUrl","http:\/\/127\.0\.0\.1:\d+\/ready\/([a-f0-9]{64})\?/.exec(
    marker,
  )?.[1];
  if (
    !sessionId ||
    !key ||
    !marker.includes('m:SetAttribute("Host","127.0.0.1");') ||
    !marker.includes('m:SetAttribute("Port","' + rojoPort + '");')
  )
    throw new StudioError({ message: "Invalid Forge launch marker or Rojo port mismatch" });
  return { sessionId, key };
}

const digest = (value: string) => createHash("sha256").update(value).digest();

async function bind(server: ReturnType<typeof createServer>, key: string) {
  const ports = digest("Hephaistos:ports:" + key);
  async function attempt(offset: number): Promise<number> {
    const port = 16384 + (ports.readUInt16LE(offset) % 32768);
    try {
      server.listen(port, "127.0.0.1");
      await once(server, "listening");
      return port;
    } catch (error) {
      if (!(
        error instanceof Error &&
        "code" in error &&
        (error.code === "EADDRINUSE" || error.code === "EACCES")
      ))
        throw error;
      if (offset === 4) throw new StudioError({ message: "No available companion port" });
      return attempt(offset + 2);
    }
  }
  return attempt(0);
}

const pair = Schema.is(
  Schema.Struct({ version: Schema.Literal(companionVersion), sessionId: Schema.String }),
);
const reply = Schema.is(
  Schema.Struct({ id: Schema.String, ok: Schema.Boolean, result: Schema.Unknown }),
);

export async function listenCompanion(
  launch: Launch,
  {
    isDev = false,
    openPanel = false,
    timeout = 10000,
  }: {
    isDev?: boolean;
    openPanel?: boolean;
    timeout?: number;
  } = {},
) {
  const ready = Promise.withResolvers<string>();
  let paired = false;
  let expired = false;
  let closed = false;
  const pending = new Map<
    string,
    {
      request: Command;
      sent: boolean;
      expiresAt: number;
      resolve: (value: unknown) => void;
      reject: (error: StudioError) => void;
    }
  >();

  async function call<A>(request: Command, valid: (value: unknown) => value is A) {
    if (!paired || closed) throw new StudioError({ message: "Companion is offline" });
    if (pending.size >= 32) throw new StudioError({ message: "Studio queue full" });
    const id = randomUUID();
    const job = Promise.withResolvers<unknown>();
    pending.set(id, { ...job, request, sent: false, expiresAt: Date.now() + timeout });
    const timer = setTimeout(
      () => job.reject(new StudioError({ message: "Studio " + request.kind + " timed out" })),
      timeout,
    );
    try {
      const result = await job.promise;
      if (!valid(result))
        throw new StudioError({ message: "Invalid companion " + request.kind + " result" });
      return result;
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  }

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
    const maxBytes =
      !pairing && [...pending.values()].some((job) => job.sent && job.request.kind === "screenshot")
        ? 24 * 1024 * 1024
        : 1024 * 1024;
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= maxBytes) chunks.push(chunk);
    });
    req.on("end", () => {
      if (size > maxBytes) return reject(413);
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString());
      } catch {
        return reject(400);
      }
      res.setHeader("Content-Type", "application/json");
      if (pairing) {
        if (expired || paired || closed || !pair(body) || body.sessionId !== launch.sessionId)
          return reject(403);
        paired = true;
        ready.resolve(body.sessionId);
        return res.end(JSON.stringify({ proof: serverProof, isDev, openPanel }));
      }
      if (reply(body)) {
        const job = pending.get(body.id);
        if (job?.sent && job.expiresAt > Date.now()) {
          pending.delete(body.id);
          if (!body.ok) {
            job.reject(
              new StudioError({
                message: typeof body.result === "string" ? body.result : "Invalid companion result",
              }),
            );
          } else job.resolve(body.result);
        }
      }
      for (const [id, job] of pending) {
        if (job.sent || job.expiresAt <= Date.now()) continue;
        job.sent = true;
        return res.end(
          JSON.stringify({ ...job.request, id, expiresAt: job.expiresAt, proof: serverProof }),
        );
      }
      return res.end(acknowledge);
    });
  });
  const port = await bind(server, launch.key);
  const proof = (role: string) =>
    digest(`Hephaistos:${role}:${launch.sessionId}:${port}:${launch.key}`).toString("base64");
  const secret = proof("pair");
  const token = proof("poll");
  const serverProof = proof("server");
  const acknowledge = JSON.stringify({ proof: serverProof });
  return {
    endpoint: "http://127.0.0.1:" + port,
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
    query: (request: StudioQuery) =>
      call(
        { kind: "query", path: request.path, properties: request.properties ?? [] },
        Schema.is(Result),
      ),
    capturePart: (name: string, nonce: string, properties: readonly string[]) =>
      call({ kind: "capturePart", name, nonce, properties }, Schema.is(Result)),
    confirmPart: (nonce: string, finish: boolean) =>
      call({ kind: "confirmPart", nonce, finish }, Schema.is(Schema.Boolean)),
    run: async (code: string) => {
      if (!code.trim() || Buffer.byteLength(code) > 128 * 1024)
        throw new StudioError({ message: "Expected 1 to 131072 bytes of Luau" });
      return call({ kind: "run", code }, Schema.is(Output));
    },
    logs: async (limit = 100) => {
      if (!Number.isInteger(limit) || limit < 1 || limit > 200)
        throw new StudioError({ message: "Expected a log limit from 1 to 200" });
      return call({ kind: "logs", limit }, Schema.is(Logs));
    },
    screenshot: async () => {
      const png = await encodePng(await call({ kind: "screenshot" }, Schema.is(Pixels)));
      if (!png) throw new StudioError({ message: "Invalid screenshot pixels" });
      return png;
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
