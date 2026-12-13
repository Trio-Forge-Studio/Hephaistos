import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import * as Schema from "effect/Schema";
import type { Scenario } from "../playtest/Scenario.ts";
import { Pixels, encodePng } from "./Screenshot.ts";

export class StudioError extends Schema.TaggedError<StudioError>()("StudioError", {
  message: Schema.String,
}) {}

export const unresponsiveMessage =
  "Studio is not responding. Close and reopen this thread's Studio to reconnect.";
export const timeoutMessage = "Studio request timed out. Check this thread's Studio in the hub.";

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
const scripts = Schema.Array(
  Schema.Struct({
    path: Schema.NonEmptyArray(Schema.NonEmptyString),
    className: Schema.NonEmptyString,
    sha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  }),
);
const consoleRead = Schema.Struct({
  problem: Schema.optionalKey(Schema.String),
  marker: Schema.String,
  errors: Schema.Array(Schema.String),
  entries: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
const running = Schema.Struct({ status: Schema.Literal("running"), round: Schema.String });
const windowMarker = Schema.String.check(Schema.isPattern(/^[a-f0-9]{24}$/));
const completed = Schema.Struct({
  status: Schema.Literal("done"),
  round: Schema.String,
  scripts,
  steps: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      outcome: Schema.Literals(["passed", "false", "error", "capture-error"]),
      checks: Schema.Array(Schema.Boolean),
      observed: Schema.Array(Schema.Record(Schema.String, Schema.Json)),
      message: Schema.String,
    }),
  ),
  server: consoleRead,
  client: consoleRead,
  clients: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        slot: Schema.Int,
        userId: Schema.Int,
        console: consoleRead,
      }),
    ),
  ),
  filmDurationMs: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1000, maximum: 30_000 })),
  ),
  filmFrameCount: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 180 })),
  ),
  arrangements: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  captureError: Schema.optionalKey(Schema.String),
  windows: Schema.optionalKey(
    Schema.Array(
      Schema.Union([
        Schema.Struct({ marker: windowMarker, name: Schema.NonEmptyString }),
        Schema.Struct({ marker: windowMarker, player: Schema.Literals([1, 2]) }),
      ]),
    ),
  ),
  images: Schema.Tuple([]),
});
export type PlayReport = typeof completed.Type;
const playResult = Schema.Union([
  running,
  Schema.Struct({
    status: Schema.Literal("window"),
    round: Schema.String,
    marker: windowMarker,
    width: Pixels.fields.width,
    height: Pixels.fields.height,
    durationMs: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 30_000 })),
  }),
  Schema.Struct({
    status: Schema.Literal("frame"),
    round: Schema.String,
    atMs: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 29_999 })),
    image: Pixels,
  }),
  Schema.Struct({
    status: Schema.Literal("image"),
    round: Schema.String,
    image: Schema.Struct({ name: Schema.NonEmptyString, ...Pixels.fields }),
  }),
  completed,
  Schema.Struct({
    status: Schema.Literal("error"),
    round: Schema.String,
    code: Schema.Literals([
      "playtest-did-not-start",
      "playtest-did-not-stop",
      "studio-tool-failed",
      "place-not-current-build",
      "consoles-not-read",
      "step-did-not-finish",
    ]),
    message: Schema.String,
  }),
]);
const Logs = Schema.Array(
  Schema.Struct({ message: Schema.String, messageType: Schema.String, timestamp: Schema.Finite }),
);
type Command =
  | { kind: "fingerprint"; services: readonly string[] }
  | { kind: "play"; round: string; scenario: Scenario; services: readonly string[] }
  | { kind: "playResult"; round: string; ack?: string }
  | { kind: "query"; path: readonly string[]; properties: readonly string[] }
  | { kind: "run"; code: string }
  | { kind: "logs"; limit: number }
  | { kind: "capturePart"; name: string; nonce: string; properties: readonly string[] }
  | { kind: "confirmPart"; nonce: string; finish: boolean }
  | { kind: "screenshot" };

export const studioResults = {
  query: Result,
  run: Output,
  play: running,
  playResult,
  logs: Logs,
  fingerprint: Schema.Struct({ scripts }),
  capturePart: Result,
  confirmPart: Schema.Boolean,
  screenshot: Schema.Struct({
    width: Schema.Int,
    height: Schema.Int,
    data: Schema.String,
    mimeType: Schema.Literal("image/png"),
  }),
};
export const companionVersion = "1.6.0";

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
  let stalled = false;
  let watchdog: NodeJS.Timeout | undefined;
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

  function rejectPending(message: string) {
    for (const job of pending.values()) job.reject(new StudioError({ message }));
    pending.clear();
  }

  function heartbeat() {
    stalled = false;
    if (watchdog) watchdog.refresh();
    else
      watchdog = setTimeout(() => {
        stalled = true;
        rejectPending(unresponsiveMessage);
      }, 16_000);
  }

  async function call<A>(request: Command, valid: (value: unknown) => value is A) {
    if (!paired || closed) throw new StudioError({ message: "Companion is offline" });
    if (stalled) throw new StudioError({ message: unresponsiveMessage });
    if (pending.size >= 32) throw new StudioError({ message: "Studio queue full" });
    const id = randomUUID();
    const job = Promise.withResolvers<unknown>();
    pending.set(id, { ...job, request, sent: false, expiresAt: Date.now() + timeout });
    const timer = setTimeout(
      () => job.reject(new StudioError({ message: timeoutMessage })),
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
      !pairing &&
      [...pending.values()].some(
        (job) =>
          job.sent && (job.request.kind === "screenshot" || job.request.kind === "playResult"),
      )
        ? 24 * 1024 * 1024
        : 1024 * 1024;
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= maxBytes) chunks.push(chunk);
    });
    req.on("end", () => {
      if (closed) return reject(403);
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
        heartbeat();
        ready.resolve(body.sessionId);
        return res.end(JSON.stringify({ proof: serverProof, isDev, openPanel }));
      }
      if (reply(body)) {
        const job = pending.get(body.id);
        if (!job?.sent || job.expiresAt <= Date.now()) return res.end(acknowledge);
        heartbeat();
        pending.delete(body.id);
        if (!body.ok) {
          job.reject(
            new StudioError({
              message: typeof body.result === "string" ? body.result : "Invalid companion result",
            }),
          );
        } else job.resolve(body.result);
      } else if (typeof body === "object" && body !== null && Object.keys(body).length === 0)
        heartbeat();
      else return reject(400);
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
    unresponsive: () => stalled,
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
    fingerprint: (services: readonly string[]) =>
      call({ kind: "fingerprint", services }, Schema.is(Schema.Struct({ scripts }))),
    play: async (round: string, scenario: Scenario, services: readonly string[]) => {
      const result = await call({ kind: "play", round, scenario, services }, Schema.is(running));
      if (result.round !== round) throw new StudioError({ message: "Unexpected playtest round." });
      return result;
    },
    playResult: async (round: string, ack?: string) => {
      const result = await call(
        { kind: "playResult", round, ...(ack ? { ack } : {}) },
        Schema.is(playResult),
      );
      if (result.round !== round) throw new StudioError({ message: "Unexpected playtest round." });
      return result;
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
      clearTimeout(watchdog);
      ready.resolve("");
      rejectPending("Studio closed");
      server.close();
      server.closeAllConnections();
    },
  };
}
