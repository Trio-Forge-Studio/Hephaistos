import { once } from "node:events";
import { createServer } from "node:http";
import { text } from "node:stream/consumers";
import type { OtlpTracer } from "effect/observability";
import { expect, test } from "vitest";
import { startLocal } from "./local.ts";

test(
  "the Worker exports only request metadata and never waits on OTLP",
  { timeout: 60000 },
  async ({ onTestFinished }) => {
    const batches: OtlpTracer.TraceData[] = [];
    const token = crypto.randomUUID();
    const dataset = "local-traces";
    const gate = Promise.withResolvers<void>();
    let mode: "ok" | "slow" | "fail" = "ok";
    const receiver = createServer(async (req, res) => {
      expect(req.url).toBe("/v1/traces");
      expect(req.headers.authorization).toBe("Bearer " + token);
      expect(req.headers["x-axiom-dataset"]).toBe(dataset);
      batches.push(JSON.parse(await text(req)));
      const status = mode === "fail" ? 500 : 200;
      if (mode === "slow") await gate.promise;
      res.writeHead(status).end();
    }).listen(0, "127.0.0.1");
    await once(receiver, "listening");
    onTestFinished(() => receiver[Symbol.asyncDispose]());
    const address = receiver.address();
    if (!address || typeof address === "string") throw new Error("Missing local port");
    const env = {
      ALCHEMY_STAGE: "staging",
      AXIOM_TRACES_DATASET: dataset,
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
      const health = await fetch(new URL("/v1/health", await disabled.ready));
      expect(await health.json()).toEqual({ status: "ok" });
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
    const { origin } = await worker.ready;
    const health = origin + "/v1/health";
    const spans = () =>
      batches.flatMap((batch) =>
        batch.resourceSpans.flatMap((resource) =>
          resource.scopeSpans.flatMap((scope) => scope.spans),
        ),
      );

    expect(await (await fetch(health)).json()).toEqual({ status: "ok" });
    await expect.poll(spans).toHaveLength(1);
    expect(batches[0]?.resourceSpans[0]?.resource.attributes).toEqual(
      expect.arrayContaining([
        { key: "service.name", value: { stringValue: "rofoundry-cloud" } },
        { key: "deployment.environment.name", value: { stringValue: "staging" } },
      ]),
    );
    expect(spans()[0]).toMatchObject({
      name: "GET /v1/health",
      attributes: expect.arrayContaining([
        { key: "http.request.method", value: { stringValue: "GET" } },
        { key: "http.route", value: { stringValue: "/v1/health" } },
        { key: "http.response.status_code", value: { intValue: 200 } },
      ]),
    });

    const traceId = "0123456789abcdef0123456789abcdef";
    const parentSpanId = "fedcba9876543210";
    const headers = { traceparent: `00-${traceId}-${parentSpanId}-01` };
    expect((await fetch(origin + "/api/auth/get-session", { headers })).status).toBe(200);
    await expect.poll(spans).toHaveLength(2);
    expect(spans()[1]).toMatchObject({ traceId, parentSpanId, name: "GET /api/auth/get-session" });

    const marker = crypto.randomUUID();
    await fetch(origin + "/api/auth/reset-password/" + marker + "?token=" + marker, {
      headers: { "x-test": marker },
    });
    await expect.poll(spans).toHaveLength(3);
    expect(spans()[2]?.name).toBe("GET /api/auth/*");
    await fetch(origin + "/api/auth/verify-email?token=" + marker);
    await expect.poll(spans).toHaveLength(4);
    expect(spans()[3]?.name).toBe("GET /api/auth/verify-email");
    expect(JSON.stringify(batches)).not.toContain(marker);
    expect(JSON.stringify(batches)).not.toMatch(/url\.(query|full)/);

    mode = "slow";
    try {
      const response = await fetch(health, { signal: AbortSignal.timeout(2000) });
      expect(await response.json()).toEqual({ status: "ok" });
      await expect.poll(spans).toHaveLength(5);
    } finally {
      gate.resolve();
    }
    mode = "fail";
    expect(await (await fetch(health)).json()).toEqual({ status: "ok" });
    await expect.poll(() => spans().length).toBeGreaterThanOrEqual(6);
  },
);
