import { once } from "node:events";
import { createServer } from "node:http";
import { text } from "node:stream/consumers";
import {
  telemetryPath,
  type TelemetryBatch,
  type TelemetrySpan,
} from "@rofoundry/contracts/telemetry";
import type { OtlpTracer } from "effect/observability";
import { expect, test } from "vitest";
import { startLocal } from "./local.ts";

const span: TelemetrySpan = {
  name: "ProjectStore.list",
  kind: "client",
  traceId: "0123456789abcdef0123456789abcdef",
  spanId: "fedcba9876543210",
  parentSpanId: "0123456789abcdef",
  startTimeMs: 1800000000000.5,
  durationMs: 1.125,
  outcome: "failure",
};
const batch: TelemetryBatch = {
  appVersion: "1.0.0-canary.20261216.1",
  channel: "canary",
  runtime: "main",
  platform: "win32",
  instanceId: "a".repeat(32),
  spans: [span],
};

test(
  "the prod Worker validates uploads before sending desktop OTLP",
  { timeout: 60000 },
  async ({ onTestFinished }) => {
    const token = crypto.randomUUID();
    const batches: OtlpTracer.TraceData[] = [];
    let mode: "ok" | "fail" | "timeout" = "ok";
    const receiver = createServer(async (req, res) => {
      expect(req.url).toBe("/v1/traces");
      expect(req.headers.authorization).toBe("Bearer " + token);
      expect(req.headers["x-axiom-dataset"]).toBe("local-traces");
      batches.push(JSON.parse(await text(req)));
      if (mode !== "timeout") res.writeHead(mode === "fail" ? 500 : 200).end();
    }).listen(0, "127.0.0.1");
    await once(receiver, "listening");
    onTestFinished(() => {
      receiver.closeAllConnections();
      return receiver[Symbol.asyncDispose]();
    });
    const address = receiver.address();
    if (!address || typeof address === "string") throw new Error("Missing local port");
    const env = {
      ALCHEMY_STAGE: "prod",
      AXIOM_TRACES_DATASET: "local-traces",
      AXIOM_INGEST_TOKEN: token,
    };
    const disabled = await startLocal(
      crypto.randomUUID(),
      "local@example.com",
      () => {},
      "cloudflare",
      env,
    );
    try {
      const response = await fetch(new URL(telemetryPath, await disabled.ready), {
        method: "POST",
        body: JSON.stringify(batch),
      });
      expect(response.status).toBe(200);
    } finally {
      await disabled.dispose();
    }
    expect(batches).toHaveLength(0);

    const worker = await startLocal(
      crypto.randomUUID(),
      "local@example.com",
      () => {},
      "cloudflare",
      {
        ...env,
        AXIOM_TRACES_URL: `http://127.0.0.1:${address.port}/v1/traces`,
      },
    );
    onTestFinished(() => worker.dispose());
    const url = new URL(telemetryPath, await worker.ready);
    const post = (body: unknown) => fetch(url, { method: "POST", body: JSON.stringify(body) });

    expect((await post({ ...batch, extra: true })).status).toBe(400);
    expect((await post({ ...batch, spans: [{ ...span, threadId: "private" }] })).status).toBe(400);
    expect((await post({ ...batch, channel: "dev" })).status).toBe(400);
    expect((await post({ ...batch, spans: [] })).status).toBe(400);
    const tooMany = Array.from({ length: 513 }, () => span);
    expect((await post({ ...batch, spans: tooMany })).status).toBe(400);
    expect((await fetch(url, { method: "POST", body: "{" })).status).toBe(400);
    const oversized = "é".repeat(512 * 1024 + 1);
    expect((await post(oversized)).status).toBe(413);
    const chunked = { method: "POST", body: new Blob([oversized]).stream(), duplex: "half" };
    expect((await fetch(url, chunked)).status).toBe(413);
    expect(batches).toHaveLength(0);

    expect((await post(batch)).status).toBe(200);
    await expect.poll(() => batches.length).toBe(2);
    expect(batches[0]?.resourceSpans).toHaveLength(1);
    const desktop = batches[0]?.resourceSpans[0];
    expect(desktop?.resource.attributes).toEqual(
      expect.arrayContaining([
        { key: "service.name", value: { stringValue: "rofoundry-main" } },
        { key: "service.version", value: { stringValue: batch.appVersion } },
        { key: "service.instance.id", value: { stringValue: batch.instanceId } },
        { key: "os.type", value: { stringValue: batch.platform } },
        { key: "rofoundry.release.channel", value: { stringValue: "canary" } },
        { key: "deployment.environment.name", value: { stringValue: "production" } },
      ]),
    );
    expect(desktop?.scopeSpans[0]?.spans).toEqual([
      {
        name: span.name,
        kind: 3,
        traceId: span.traceId,
        spanId: span.spanId,
        parentSpanId: span.parentSpanId,
        startTimeUnixNano: "1800000000000500000",
        endTimeUnixNano: "1800000000001625000",
        attributes: [{ key: "outcome", value: { stringValue: "failure" } }],
        status: { code: 2 },
      },
    ]);
    expect(batches[1]?.resourceSpans[0]?.scopeSpans[0]?.spans[0]?.name).toBe("POST /v1/telemetry");

    mode = "fail";
    expect((await post(batch)).status).toBe(502);
    mode = "timeout";
    expect((await post(batch)).status).toBe(502);
  },
);

test(
  "without an endpoint the Worker still validates and rate limits each IP",
  { timeout: 60000 },
  async ({ onTestFinished }) => {
    const worker = await startLocal(crypto.randomUUID(), "local@example.com", () => {});
    onTestFinished(() => worker.dispose());
    const url = new URL(telemetryPath, await worker.ready);
    const post = (ip: string, forwarded: string) =>
      fetch(url, {
        method: "POST",
        headers: { "CF-Connecting-IP": ip, "X-Forwarded-For": forwarded },
        body: JSON.stringify(batch),
      });
    expect((await fetch(url, { method: "POST", body: "{}" })).status).toBe(400);
    // Miniflare resets counters at the wall-clock minute boundary.
    async function burst(ip: string) {
      const minute = Math.floor(Date.now() / 60000);
      const responses = await Promise.all(Array.from({ length: 120 }, () => post(ip, "192.0.2.3")));
      expect(responses.every((response) => response.status === 200)).toBe(true);
      const limited = await post(ip, "192.0.2.4");
      return minute === Math.floor(Date.now() / 60000) ? limited : undefined;
    }
    const limited = (await burst("192.0.2.1")) ?? (await burst("192.0.2.2"));
    expect(limited?.status).toBe(429);
    expect(limited?.headers.get("retry-after")).toBe("60");
    expect((await post("192.0.2.5", "192.0.2.3")).status).toBe(200);
  },
);
