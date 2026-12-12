import { randomUUID } from "node:crypto";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vitest";
import { make } from "../threads/StudioHost.ts";

const launch = vi.hoisted(() => vi.fn());
const pending = vi.hoisted(() => vi.fn(async () => false));
const recover = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./Ownership.ts", () => ({ hasOwner: pending }));
vi.mock("./Studio.ts", () => ({ createStudio: launch, recoverStudio: recover }));
vi.mock("../mcp/Build.ts", () => ({ build: () => Effect.succeed({ isError: false }) }));
vi.mock("../toolchain/Toolchain.ts", () => ({ provision: () => Effect.succeed({ env: {} }) }));

const workspace = { threadId: randomUUID(), folder: "game" };
const session = () => ({
  ...workspace,
  studio: { pid: 123 },
  rojo: { port: 456 },
  companionVersion: "1",
  close: vi.fn(async () => {}),
  exited: vi.fn(() => false),
});

it.effect("close failure clears readiness and permits another launch", () =>
  Effect.gen(function* () {
    launch.mockReset();
    const host = yield* make("home");
    const first = session();
    first.close.mockRejectedValue(new Error("down failed"));
    launch.mockResolvedValueOnce(first).mockResolvedValueOnce(session());
    yield* host.acquire(workspace);
    assert.equal((yield* Effect.flip(host.close(workspace.threadId))).reason, "down failed");
    assert.deepEqual(yield* Stream.runCollect(host.watch.pipe(Stream.take(1))), [null]);
    assert.notStrictEqual((yield* host.acquire(workspace)).close, first.close);
  }),
);

it.effect("the host retires only an exited Studio and stops probing it", () =>
  Effect.gen(function* () {
    launch.mockReset();
    const host = yield* make("home");
    const first = session();
    launch.mockResolvedValueOnce(first);
    yield* host.acquire(workspace);
    yield* TestClock.adjust("4 seconds");
    assert.equal(first.close.mock.calls.length, 0);
    first.exited.mockReturnValue(true);
    yield* TestClock.adjust("4 seconds");
    assert.deepEqual(yield* Stream.runCollect(host.watch.pipe(Stream.take(1))), [null]);
    assert.equal(first.close.mock.calls.length, 1);
    first.exited.mockClear();
    yield* TestClock.adjust("4 seconds");
    assert.equal(first.exited.mock.calls.length, 0);
    const next = session();
    launch.mockResolvedValueOnce(next);
    yield* host.acquire(workspace);
    next.exited.mockReturnValue(true);
    yield* TestClock.adjust("2 seconds");
    assert.equal(next.close.mock.calls.length, 1);
  }),
);

it.effect("startup recovers a recorded session before the next Studio opens", () =>
  Effect.gen(function* () {
    pending.mockResolvedValueOnce(true);
    const host = yield* make("home");
    yield* host.close(undefined);
    assert.equal(recover.mock.calls.length, 1);
  }),
);
