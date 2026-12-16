import { randomBytes } from "node:crypto";
import { releaseChannel } from "@rofoundry/contracts/release";
import {
  telemetryMaxSpans,
  telemetryPath,
  type TelemetryBatch,
  type TelemetrySpan,
} from "@rofoundry/contracts/telemetry";
import { appVersion } from "./config.ts";

const instanceId = randomBytes(16).toString("hex");
const batchSize = Math.min(256, telemetryMaxSpans);
const intervalMs = 10_000;

export function makeExporter(origin: string, platform: TelemetryBatch["platform"]) {
  const queue: TelemetrySpan[] = [];
  let active: AbortController | undefined;
  let sending: Promise<void> | undefined;
  let enabled = false;
  let closed = false;

  async function post(spans: TelemetrySpan[], signal: AbortSignal) {
    const batch: TelemetryBatch = {
      appVersion,
      channel: releaseChannel,
      runtime: "server",
      platform,
      instanceId,
      spans,
    };
    const first = spans[0]!;
    const response = await fetch(origin + telemetryPath, {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        "content-type": "application/json",
        traceparent: `00-${first.traceId}-${first.spanId}-01`,
      },
      body: JSON.stringify(batch),
    });
    await response.body?.cancel();
  }

  function flush() {
    if (sending || !queue.length || closed) return;
    const controller = new AbortController();
    active = controller;
    const timeout = setTimeout(() => controller.abort(), intervalMs);
    sending = post(queue.splice(0, batchSize), controller.signal)
      .catch(() => {})
      .finally(() => {
        clearTimeout(timeout);
        active = undefined;
        sending = undefined;
        if (queue.length >= batchSize) flush();
      });
  }

  const timer = setInterval(flush, intervalMs);
  return {
    setEnabled(on: boolean) {
      enabled = on;
      if (!on) {
        queue.length = 0;
        active?.abort();
      }
    },
    offer: (span: TelemetrySpan) => {
      if (!enabled || closed) return;
      if (queue.length === 2048) queue.shift();
      queue.push(span);
      if (queue.length >= batchSize) flush();
    },
    async close() {
      clearInterval(timer);
      closed = true;
      const final = new AbortController();
      const deadline = setTimeout(() => {
        active?.abort();
        final.abort();
      }, 1000);
      const last = queue.length
        ? post(queue.splice(0, batchSize), final.signal).catch(() => {})
        : undefined;
      await Promise.all([sending, last]);
      clearTimeout(deadline);
    },
  };
}
