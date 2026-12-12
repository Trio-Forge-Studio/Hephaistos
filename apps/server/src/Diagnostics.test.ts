import { assert, it } from "@effect/vitest";
import { Diagnostics, log } from "@hephaistos/contracts/diagnostics";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vitest";

it.effect("correlates silent logs with timed spans and excludes private values", () =>
  Effect.gen(function* () {
    const { snapshot } = yield* Diagnostics;
    const secret = "private-token";
    const write = vi.fn();
    const output = new Proxy(yield* Console.Console, { get: () => write });
    yield* Effect.gen(function* () {
      yield* Effect.logDebug(secret).pipe(Effect.annotateLogs({ secret }));
      yield* TestClock.adjust("12 millis");
      yield* log("agent.failed");
      return yield* Effect.fail(secret);
    }).pipe(
      Effect.withSpan("Agent.turn.codex", { attributes: { secret } }),
      Effect.provideService(Console.Console, output),
      Effect.exit,
    );
    yield* Effect.interrupt.pipe(Effect.withSpan("Backend.launch"), Effect.exit);
    assert.isEmpty(write.mock.calls);
    const { logs, spans } = yield* snapshot;
    assert.deepStrictEqual(
      spans.map((span) => [span.name, span.outcome, span.durationMs]),
      [
        ["Agent.turn.codex", "failure", 12],
        ["Backend.launch", "interrupted", 0],
      ],
    );
    assert.strictEqual(logs[0]?.level, "Debug");
    assert.strictEqual(logs[1]?.event, "agent.failed");
    assert.strictEqual(logs[1]?.level, "Error");
    assert.strictEqual(logs[1]?.spanId, spans[0]?.spanId);
    assert.strictEqual(logs[1]?.traceId, spans[0]?.traceId);
    assert.notInclude(JSON.stringify({ logs, spans }), secret);
  }).pipe(Effect.provide(Diagnostics.layer)),
);

it.effect("evicts old records and isolates each runtime", () =>
  Effect.gen(function* () {
    const { snapshot } = yield* Diagnostics;
    yield* log("backend.ready").pipe(Effect.withSpan("Backend.handshake"));
    yield* Effect.repeat(log("server.listening").pipe(Effect.withSpan("Server.start")), {
      times: 255,
    });
    const recent = yield* snapshot;
    assert.lengthOf(recent.logs, 256);
    assert.lengthOf(recent.spans, 256);
    assert.isTrue(
      recent.spans.every((span) => span.name === "Server.start" && span.outcome === "success"),
    );
    assert.isTrue(recent.logs.every((entry) => entry.event === "server.listening"));
    const isolated = yield* Diagnostics.use((service) => service.snapshot).pipe(
      Effect.provide(Layer.fresh(Diagnostics.layer)),
    );
    assert.deepStrictEqual(isolated, { logs: [], spans: [] });
  }).pipe(Effect.provide(Diagnostics.layer)),
);
