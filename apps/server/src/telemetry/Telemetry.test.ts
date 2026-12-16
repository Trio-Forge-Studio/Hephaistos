import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Diagnostics } from "@rofoundry/contracts/diagnostics";
import { TelemetryBatch, telemetryPath } from "@rofoundry/contracts/telemetry";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect, it, vi } from "vitest";
import { Telemetry } from "./Telemetry.ts";

it("exports only scrubbed server operations, never its own HTTP request", async () => {
  const decode = Schema.decodeUnknownSync(Schema.fromJsonString(TelemetryBatch), {
    onExcessProperty: "error",
  });
  const batches: TelemetryBatch[] = [];
  const rejected: string[] = [];
  const receiver = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      try {
        expect(req.url).toBe(telemetryPath);
        expect(req.method).toBe("POST");
        const batch = decode(body);
        const first = batch.spans[0]!;
        expect(req.headers.traceparent).toBe(`00-${first.traceId}-${first.spanId}-01`);
        batches.push(batch);
        res.writeHead(204).end();
      } catch {
        rejected.push("invalid request");
        res.writeHead(400).end();
      }
    });
  });
  const dir = await mkdtemp(join(tmpdir(), "rofoundry-telemetry-"));
  vi.stubEnv("ROFOUNDRY_TELEMETRY_ENABLED", "true");
  vi.stubEnv("DO_NOT_TRACK", "0");
  try {
    receiver.listen(0, "127.0.0.1");
    await once(receiver, "listening");
    const address = receiver.address();
    if (!address || typeof address === "string") throw new Error("Missing test port");
    const origin = "http://127.0.0.1:" + address.port;
    const threadId = randomUUID();
    await Effect.runPromise(
      Effect.gen(function* () {
        const diagnostics = yield* Diagnostics;
        const telemetry = yield* Telemetry;
        yield* Effect.void.pipe(Effect.withSpan("Discarded"));
        yield* telemetry.set(false);
        yield* Effect.void.pipe(Effect.withSpan("Disabled"));
        yield* telemetry.set(true);
        yield* Effect.repeat(
          Effect.void.pipe(
            Effect.withSpan("private path/", { attributes: { threadId, secret: "private" } }),
          ),
          { times: 255 },
        );
        yield* Effect.promise(() => vi.waitFor(() => expect(batches).toHaveLength(1)));
        const snapshot = yield* diagnostics.snapshot;
        expect(snapshot.spans.every((s) => s.name === "other" && s.threadId === threadId)).toBe(
          true,
        );
        yield* Effect.void.pipe(Effect.withSpan("Server.stop"));
      }).pipe(
        Effect.provide(Telemetry.layer(dir, origin).pipe(Layer.provideMerge(Diagnostics.layer))),
      ),
    );
    expect(rejected).toEqual([]);
    expect(batches.map((batch) => batch.runtime)).toEqual(["server", "server"]);
    expect(batches[0]?.spans).toHaveLength(256);
    expect(batches[0]?.spans.every((s) => s.name === "other")).toBe(true);
    expect(batches[1]?.spans.map((s) => s.name)).toEqual(["Server.stop"]);
    expect(JSON.stringify(batches)).not.toContain(threadId);
    expect(() => decode(JSON.stringify({ ...batches[0], unexpected: 1 }))).toThrow();
    expect(() =>
      decode(JSON.stringify({ ...batches[0], spans: [{ ...batches[0]?.spans[0], threadId }] })),
    ).toThrow();
  } finally {
    vi.unstubAllEnvs();
    receiver.close();
    await rm(dir, { recursive: true, force: true });
  }
});
