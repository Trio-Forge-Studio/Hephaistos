import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TelemetryBatch, type TelemetrySpan } from "@rofoundry/contracts/telemetry";
import * as Schema from "effect/Schema";
import { makeExporter } from "./exporter.ts";

const span: TelemetrySpan = {
  name: "ProjectStore.list",
  kind: "internal",
  traceId: "a".repeat(32),
  spanId: "b".repeat(16),
  startTimeMs: 1,
  durationMs: 1,
  outcome: "success",
};
const request = vi.fn<typeof fetch>();
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(TelemetryBatch), {
  onExcessProperty: "error",
});
const batches = () => request.mock.calls.map(([, init]) => decode(init?.body));
const pending = (_input: Parameters<typeof fetch>[0], init?: RequestInit) =>
  new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
  });

function start() {
  const exporter = makeExporter("https://cloud.example", "win32");
  exporter.setEnabled(true);
  return exporter;
}
beforeEach(() => {
  vi.useFakeTimers();
  request.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("flushes after ten seconds or 256 completed spans, whichever comes first", async () => {
  const exporter = start();
  exporter.offer(span);
  await vi.advanceTimersByTimeAsync(9999);
  expect(request).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(batches()[0]?.spans).toEqual([span]);
  for (let i = 0; i < 255; i++) exporter.offer(span);
  expect(request).toHaveBeenCalledTimes(1);
  exporter.offer(span);
  expect(batches()[1]?.spans).toHaveLength(256);
  expect(batches()[1]?.instanceId).toBe(batches()[0]?.instanceId);
  await exporter.close();
  expect(request).toHaveBeenCalledTimes(2);
});

it("keeps only the newest 2048 queued spans during a slow request and drops the timed-out batch", async () => {
  request.mockImplementationOnce(pending);
  const exporter = start();
  for (let i = 0; i < 256 + 2048 + 7; i++) exporter.offer({ ...span, startTimeMs: i });
  await vi.advanceTimersByTimeAsync(9999);
  expect(request).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(
    batches()
      .slice(1)
      .flatMap((batch) => batch.spans.map((s) => s.startTimeMs)),
  ).toEqual(Array.from({ length: 2048 }, (_, i) => i + 263));
  await exporter.close();
});

it("never retries an HTTP error or a network failure", async () => {
  request
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockRejectedValueOnce(new Error("offline"));
  const exporter = start();
  exporter.offer(span);
  await vi.advanceTimersByTimeAsync(20000);
  exporter.offer({ ...span, name: "Second" });
  await vi.advanceTimersByTimeAsync(20000);
  await exporter.close();
  expect(batches().map((b) => b.spans.map((s) => s.name))).toEqual([[span.name], ["Second"]]);
});

it("aborts an active send and discards queued and disabled spans across opt-out", async () => {
  request.mockImplementationOnce(pending);
  const exporter = start();
  for (let i = 0; i < 257; i++) exporter.offer(span);
  exporter.setEnabled(false);
  exporter.offer(span);
  await vi.advanceTimersByTimeAsync(10000);
  expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  exporter.setEnabled(true);
  exporter.offer({ ...span, name: "After" });
  await exporter.close();
  expect(batches()[1]?.spans.map((s) => s.name)).toEqual(["After"]);
});

it("flushes once on shutdown with a one second deadline", async () => {
  request.mockImplementationOnce(pending);
  const exporter = start();
  exporter.offer(span);
  const closing = exporter.close();
  await vi.advanceTimersByTimeAsync(999);
  expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await closing;
  expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("shares the shutdown deadline between an active send and the final batch", async () => {
  request.mockImplementationOnce(pending).mockImplementationOnce(pending);
  const exporter = start();
  for (let i = 0; i < 256; i++) exporter.offer(span);
  exporter.offer({ ...span, name: "Last" });
  const closing = exporter.close();
  await vi.advanceTimersByTimeAsync(1000);
  await closing;
  expect(batches().map((batch) => batch.spans.length)).toEqual([256, 1]);
  expect(request.mock.calls.every(([, init]) => init?.signal?.aborted)).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});
