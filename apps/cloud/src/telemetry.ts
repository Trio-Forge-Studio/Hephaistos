import { releaseResourceAttributes } from "@rofoundry/contracts/release";
import { TelemetryBatch, type TelemetrySpan } from "@rofoundry/contracts/telemetry";
import { Option, Schema } from "effect";
import { telemetryRateLimit } from "../runtime.ts";
import { traceHeaders, type TraceEnv } from "./observability.ts";

export interface TelemetryEnv extends TraceEnv {
  TELEMETRY_RATE_LIMIT: RateLimit;
}

const maxBytes = 1024 * 1024;
const decodeBatch = Schema.decodeUnknownOption(Schema.fromJsonString(TelemetryBatch), {
  onExcessProperty: "error",
});

async function readBody(request: Request) {
  if (Number(request.headers.get("content-length")) > maxBytes) return undefined;
  if (!request.body) return "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  for await (const chunk of request.body) {
    bytes += chunk.byteLength;
    if (bytes > maxBytes) return undefined;
    body += decoder.decode(chunk, { stream: true });
  }
  return body + decoder.decode();
}

const kinds = { internal: 1, server: 2, client: 3, producer: 4, consumer: 5 };
const attribute = (key: string, stringValue: string) => ({ key, value: { stringValue } });

function nanos(ms: number) {
  const whole = Math.trunc(ms);
  return BigInt(whole) * 1_000_000n + BigInt(Math.round((ms - whole) * 1e6));
}

function otlpSpan(span: TelemetrySpan) {
  const start = nanos(span.startTimeMs);
  return {
    name: span.name,
    kind: kinds[span.kind],
    traceId: span.traceId,
    spanId: span.spanId,
    parentSpanId: span.parentSpanId,
    startTimeUnixNano: String(start),
    endTimeUnixNano: String(start + nanos(span.durationMs)),
    attributes: [attribute("outcome", span.outcome)],
    status: { code: span.outcome === "failure" ? 2 : 0 },
  };
}

function otlpBatch(batch: TelemetryBatch) {
  const attributes = Object.entries({
    "service.name": `rofoundry-${batch.runtime}`,
    "service.version": batch.appVersion,
    "service.instance.id": batch.instanceId,
    "os.type": batch.platform,
    ...releaseResourceAttributes(batch.channel),
  }).map(([key, value]) => attribute(key, value));
  return {
    resourceSpans: [
      {
        resource: { attributes },
        scopeSpans: [{ scope: { name: "rofoundry" }, spans: batch.spans.map(otlpSpan) }],
      },
    ],
  };
}

export async function postTelemetry(request: Request, env: TelemetryEnv) {
  const key = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const { success } = await env.TELEMETRY_RATE_LIMIT.limit({ key });
  if (!success) {
    return new Response(null, {
      status: 429,
      headers: { "Retry-After": String(telemetryRateLimit.simple.period) },
    });
  }

  const body = await readBody(request).catch(() => "");
  if (body === undefined) return new Response(null, { status: 413 });
  const batch = Option.getOrUndefined(decodeBatch(body));
  if (!batch || (env.ALCHEMY_STAGE === "prod" && batch.channel === "dev")) {
    return new Response(null, { status: 400 });
  }
  if (!env.AXIOM_TRACES_URL) return new Response(null);

  const upstream = await fetch(env.AXIOM_TRACES_URL, {
    method: "POST",
    headers: { ...traceHeaders(env), "Content-Type": "application/json" },
    body: JSON.stringify(otlpBatch(batch)),
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  }).catch(() => undefined);
  return new Response(null, { status: upstream?.ok ? 200 : 502 });
}
