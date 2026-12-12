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
import * as Tracer from "effect/Tracer";

import { ThreadId } from "./ipc.ts";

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

interface Span {
  readonly name: string;
  readonly kind: Tracer.SpanKind;
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId: string | undefined;
  readonly threadId: ThreadId | undefined;
  readonly startTimeMs: number;
  readonly durationMs: number;
  readonly outcome: "success" | "failure" | "interrupted";
}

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
  /^[0-9a-f]{32}$/i.test(span.traceId) ? span.traceId : "";

const isThreadId = Schema.is(ThreadId);

export class Diagnostics extends Context.Service<
  Diagnostics,
  {
    readonly snapshot: Effect.Effect<{
      readonly logs: ReadonlyArray<Log>;
      readonly spans: ReadonlyArray<Span>;
    }>;
  }
>()("@hephaistos/contracts/Diagnostics") {
  static readonly layer = Layer.syncContext(() => {
    const logs = history<Log>();
    const spans = history<Span>();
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
        spans.add({
          name: /^[a-zA-Z][a-zA-Z0-9._]{0,95}$/.test(this.name) ? this.name : "other",
          kind: this.kind,
          traceId: traceId(this),
          spanId: this.spanId,
          parentSpanId: parent && /^[0-9a-f]{16}$/i.test(parent.spanId) ? parent.spanId : undefined,
          threadId: isThreadId(threadId) ? threadId : undefined,
          startTimeMs: Number(this.startTime) / 1e6,
          durationMs: Number(time - this.startTime) / 1e6,
          outcome: Exit.isSuccess(exit)
            ? "success"
            : Cause.hasInterruptsOnly(exit.cause)
              ? "interrupted"
              : "failure",
        });
      }
    }

    return Context.make(Diagnostics, {
      snapshot: Effect.sync(() => ({ logs: logs.snapshot(), spans: spans.snapshot() })),
    }).pipe(
      Context.add(References.MinimumLogLevel, "Debug"),
      Context.add(Logger.CurrentLoggers, new Set([logger])),
      Context.add(Tracer.Tracer, Tracer.make({ span: (options) => new RecordedSpan(options) })),
    );
  });
}
