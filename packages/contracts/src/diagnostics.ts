import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import type * as LogLevel from "effect/LogLevel";
import * as MutableList from "effect/MutableList";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Tracer from "effect/Tracer";

import { ThreadId } from "./ipc.ts";
import type { TelemetrySpan } from "./telemetry.ts";

const levels = {
  "desktop.failed": "Error",
  "backend.ready": "Info",
  "backend.failed": "Warn",
  "session.ready": "Info",
  "server.failed": "Error",
  "server.listening": "Info",
  "server.disconnected": "Info",
  "studio.maintenanceFailed": "Error",
  "worktree.cleanupFailed": "Warn",
  "worktree.renameRollbackFailed": "Warn",
  "agent.failed": "Error",
  "restart.disabled": "Info",
  "restart.limited": "Warn",
  "restart.started": "Info",
  "restart.failed": "Warn",
  "tool.failed": "Warn",
} as const;

type Event = keyof typeof levels;

const isEvent = (value: unknown): value is Event =>
  typeof value === "string" && Object.hasOwn(levels, value);

export const log = (event: Event) =>
  Effect.flatMap(Effect.serviceOption(Diagnostics), (diagnostics) =>
    Option.isSome(diagnostics) ? Effect.logWithLevel(levels[event])(event) : Effect.void,
  );

export const logFailure = (event: Event) => (cause: Cause.Cause<unknown>) =>
  Cause.hasInterruptsOnly(cause) ? Effect.void : log(event);

interface Log {
  readonly event: Event | undefined;
  readonly level: LogLevel.LogLevel;
  readonly timeMs: number;
  readonly traceId: string | undefined;
  readonly spanId: string | undefined;
}

interface Span extends TelemetrySpan {
  readonly threadId: ThreadId | undefined;
}

type Sink = (span: TelemetrySpan) => void;

function history<A>() {
  const entries = MutableList.make<A>();
  return {
    add(entry: A) {
      if (entries.length === 256) MutableList.take(entries);
      MutableList.append(entries, Object.freeze(entry));
    },
    snapshot: () => MutableList.toArray(entries),
  };
}

const traceId = (span: Tracer.AnySpan) =>
  /^[0-9a-f]{32}$/i.test(span.traceId) ? span.traceId.toLowerCase() : "";

const isThreadId = Schema.is(ThreadId);

export class Diagnostics extends Context.Service<
  Diagnostics,
  {
    readonly attach: (sink: Sink) => Effect.Effect<void, never, Scope.Scope>;
    readonly snapshot: Effect.Effect<{
      readonly logs: ReadonlyArray<Log>;
      readonly spans: ReadonlyArray<Span>;
    }>;
  }
>()("@rofoundry/contracts/Diagnostics") {
  static readonly layer = Layer.syncContext(() => {
    const logs = history<Log>();
    const spans = history<Span>();
    let sink: Sink | undefined;
    const logger = Logger.make(({ fiber, date, message, logLevel }) => {
      const current = Context.getOrUndefined(fiber.context, Tracer.ParentSpan);
      const event: unknown = Array.isArray(message) ? message[0] : undefined;
      logs.add({
        event: isEvent(event) ? event : undefined,
        level: logLevel,
        timeMs: date.getTime(),
        traceId: current && traceId(current),
        spanId: current instanceof Tracer.NativeSpan ? current.spanId : undefined,
      });
    });

    class RecordedSpan extends Tracer.NativeSpan {
      override end(time: bigint, exit: Exit.Exit<unknown, unknown>) {
        if ("endTime" in this.status) return;
        super.end(time, exit);
        if (!this.sampled) return;
        const parent = Option.getOrUndefined(this.parent);
        const threadId = this.attributes.get("threadId");
        const record: TelemetrySpan = {
          name: /^[a-zA-Z][a-zA-Z0-9._]{0,95}$/.test(this.name) ? this.name : "other",
          kind: this.kind,
          traceId: traceId(this),
          spanId: this.spanId,
          ...(parent && /^[0-9a-f]{16}$/i.test(parent.spanId)
            ? { parentSpanId: parent.spanId.toLowerCase() }
            : {}),
          startTimeMs: Number(this.startTime) / 1e6,
          durationMs: Number(time - this.startTime) / 1e6,
          outcome: Exit.isSuccess(exit)
            ? "success"
            : Cause.hasInterruptsOnly(exit.cause)
              ? "interrupted"
              : "failure",
        };
        spans.add({ ...record, threadId: isThreadId(threadId) ? threadId : undefined });
        if (record.traceId && record.durationMs >= 0) sink?.(record);
      }
    }

    return Context.make(Diagnostics, {
      attach: (consume) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            sink = consume;
          }),
          () =>
            Effect.sync(() => {
              sink = undefined;
            }),
        ),
      snapshot: Effect.sync(() => ({ logs: logs.snapshot(), spans: spans.snapshot() })),
    }).pipe(
      Context.add(References.MinimumLogLevel, "Debug"),
      Context.add(Logger.CurrentLoggers, new Set([logger])),
      Context.add(Tracer.Tracer, Tracer.make({ span: (options) => new RecordedSpan(options) })),
    );
  });
}
