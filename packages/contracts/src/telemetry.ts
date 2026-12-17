import { Schema } from "effect";

import { ReleaseChannel } from "./release.ts";

export const telemetryPath = "/v1/telemetry";
export const telemetryMaxSpans = 512;

const hex = (length: number) =>
  Schema.String.check(Schema.isPattern(new RegExp(`^[0-9a-f]{${length}}$`)));
const milliseconds = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

export const TelemetrySpan = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/^[a-zA-Z][a-zA-Z0-9._]{0,95}$/)),
  kind: Schema.Literals(["internal", "server", "client", "producer", "consumer"]),
  traceId: hex(32),
  spanId: hex(16),
  parentSpanId: Schema.optionalKey(hex(16)),
  startTimeMs: milliseconds,
  durationMs: milliseconds,
  outcome: Schema.Literals(["success", "failure", "interrupted"]),
});
export type TelemetrySpan = typeof TelemetrySpan.Type;

export const TelemetryBatch = Schema.Struct({
  appVersion: Schema.String.check(Schema.isPattern(/^\d+\.\d+\.\d+(-canary\.\d{8}\.\d+)?$/)),
  channel: ReleaseChannel,
  runtime: Schema.Literals(["main", "renderer", "server"]),
  platform: Schema.Literals(["win32", "darwin", "linux"]),
  instanceId: hex(32),
  spans: Schema.Array(TelemetrySpan).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(telemetryMaxSpans),
  ),
});
export type TelemetryBatch = typeof TelemetryBatch.Type;
