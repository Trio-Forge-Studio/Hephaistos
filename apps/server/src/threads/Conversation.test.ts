import { randomUUID } from "node:crypto";

import { assert, it } from "@effect/vitest";
import { type Message, ProjectId, ThreadId } from "@hephaistos/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { afterEach, beforeEach, vi } from "vitest";

import { conversation, problem, type Run } from "./Conversation.ts";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const thread = {
  id: ThreadId.make(randomUUID()),
  projectId: ProjectId.make("game"),
  provider: "claude",
  title: "Test",
  defaultModel: null,
  folder: "game",
  branch: "main",
  baseCommit: "test",
  createdAt: "today",
} as const;

it.effect(
  "each watcher receives only changes since its last pull, even across skipped updates",
  () =>
    Effect.gen(function* () {
      const history = Array.from({ length: 1_000 }, (_, i): Message => ({
        id: String(i),
        kind: "user",
        text: `Message ${i}`,
      }));
      const chat = conversation(history);
      const slow = yield* Stream.toPull(chat.watch);
      const [initial] = yield* slow;
      assert.strictEqual(initial.append, "");
      assert.deepStrictEqual(initial.messages, history);

      const started = yield* Deferred.make<Parameters<Run>[0]>();
      const turn = chat.runTurn(
        thread,
        { prompt: "Hello" },
        (input) => Deferred.succeed(started, input).pipe(Effect.andThen(Effect.never)),
        () => Effect.void,
        Effect.succeed("prompt-id"),
      );
      yield* Effect.forkScoped(turn);
      const { emit } = yield* Deferred.await(started);
      emit({ kind: "assistant", text: "One" });
      vi.advanceTimersByTime(50);
      const [first] = yield* slow;
      assert.strictEqual(first.append, "");
      assert.deepStrictEqual(
        first.messages.map((m) => m.text),
        ["Hello", "One"],
      );

      emit({ kind: "assistant", text: " two" });
      vi.advanceTimersByTime(50);
      const late = yield* Stream.toPull(chat.watch);
      const [snapshot] = yield* late;
      assert.strictEqual(snapshot.append, "");
      assert.strictEqual(snapshot.messages.length, history.length + 2);
      assert.strictEqual(snapshot.messages.at(-1)?.text, "One two");

      emit({ kind: "tool", text: "Edit" });
      emit({ kind: "assistant", text: "Done" });
      vi.advanceTimersByTime(50);
      const [caughtUp] = yield* slow;
      assert.strictEqual(caughtUp.append, " two");
      assert.deepStrictEqual(
        caughtUp.messages.map((m) => m.text),
        ["Edit", "Done"],
      );
      const [appended] = yield* late;
      assert.strictEqual(appended.append, "");
      assert.deepStrictEqual(
        appended.messages.map((m) => m.text),
        ["Edit", "Done"],
      );
      emit({ kind: "assistant", text: " 🚀" });
      vi.advanceTimersByTime(50);
      const [continued] = yield* slow;
      assert.strictEqual(continued.append, " 🚀");
      assert.deepStrictEqual(continued.messages, []);
      yield* chat.interrupt;
    }),
);

it.effect(
  "finishes parallel calls independently without saving live status or extra messages",
  () =>
    Effect.gen(function* () {
      const chat = conversation([]);
      const started = yield* Deferred.make<Parameters<Run>[0]>();
      const pull = yield* Stream.toPull(chat.watch);
      yield* pull;
      let history: readonly Message[] = [];
      const turn = yield* chat
        .runTurn(
          thread,
          { prompt: "Hello" },
          (input) => Deferred.succeed(started, input).pipe(Effect.andThen(Effect.never)),
          (messages) =>
            Effect.sync(() => {
              history = messages;
            }),
          Effect.succeed("prompt-id"),
        )
        .pipe(Effect.forkScoped);
      const { onTool } = yield* Deferred.await(started);
      onTool({ type: "tool", id: "a", tool: "Read", detail: "a.ts" });
      onTool({ type: "tool", id: "b", tool: "Bash" });
      const [both] = yield* pull;
      const ids = both.messages.slice(1).map((m) => m.id);
      assert.strictEqual(ids.length, 2);
      assert.notStrictEqual(ids[0], ids[1]);
      assert.deepStrictEqual(both.activeToolIds, ids);
      onTool({ type: "toolCompleted", id: "b" });
      const [one] = yield* pull;
      assert.deepStrictEqual(one.activeToolIds, ids.slice(0, 1));
      assert.deepStrictEqual(one.messages, []);
      assert.strictEqual(one.append, "");
      onTool({ type: "toolCompleted", id: "b" });
      yield* chat.interrupt;
      yield* Fiber.join(turn);
      onTool({ type: "tool", id: "late", tool: "Edit" });
      const [stopped] = yield* pull;
      assert.deepStrictEqual(stopped.activeToolIds, []);
      assert.deepStrictEqual(
        stopped.messages.map((m) => m.text),
        ["Turn stopped."],
      );
      assert.deepStrictEqual(history.slice(0, 2), [
        { kind: "tool", id: ids[0]!, text: "Read", detail: "a.ts" },
        { kind: "tool", id: ids[1]!, text: "Bash" },
      ]);
      const restored = yield* Stream.runHead(conversation(history).watch);
      assert.deepStrictEqual(Option.getOrThrow(restored).activeToolIds, []);
    }),
);

it.effect("batches from the first chunk and flushes before a tool, permission or stop", () =>
  Effect.gen(function* () {
    const chat = conversation([]);
    const snapshot = Stream.runHead(chat.watch).pipe(Effect.map(Option.getOrThrow));
    const started = yield* Deferred.make<Parameters<Run>[0]>();
    let saved: readonly Message[] = [];
    const turn = yield* chat
      .runTurn(
        thread,
        { prompt: "Hello" },
        (input) => Deferred.succeed(started, input).pipe(Effect.andThen(Effect.never)),
        (messages) =>
          Effect.sync(() => {
            saved = messages;
          }),
        Effect.succeed("prompt-id"),
      )
      .pipe(Effect.forkScoped);
    const { emit, ask, onTool } = yield* Deferred.await(started);
    const append = (text: string) => emit({ kind: "assistant", text });
    append("abc");
    vi.advanceTimersByTime(49);
    append("\nd");
    assert.strictEqual((yield* snapshot).messages.length, 1);
    vi.advanceTimersByTime(1);
    assert.strictEqual((yield* snapshot).messages.at(-1)?.text, "abc\nd");
    append("ef");
    onTool({ type: "tool", id: "read", tool: "Read" });
    assert.deepStrictEqual(
      (yield* snapshot).messages.map((m) => m.text),
      ["Hello", "abc\ndef", "Read"],
    );
    append("Need access");
    const approval = ask({ tool: "Edit", description: "config" });
    const pending = yield* snapshot;
    assert.strictEqual(pending.messages.at(-1)?.text, "Need access");
    assert.strictEqual(pending.permission?.tool, "Edit");
    onTool({ type: "toolCompleted", id: "read" });
    yield* chat.respond(pending.permission!.id, true);
    assert.isTrue(yield* Effect.promise(() => approval));
    assert.deepStrictEqual((yield* snapshot).activeToolIds, []);
    append(" now");
    yield* chat.interrupt;
    append("ignored");
    yield* Fiber.join(turn);
    assert.deepStrictEqual(
      saved.map((m) => m.text),
      ["abc\ndef", "Read", "Need access now", "Turn stopped."],
    );
    assert.strictEqual(vi.getTimerCount(), 0);
  }),
);

it.effect(
  "saves the final partial batch on success and failure without leaking into the next turn",
  () =>
    Effect.gen(function* () {
      const chat = conversation([]);
      const replies: string[][] = [];
      for (const fail of [false, true]) {
        yield* chat.runTurn(
          { ...thread, provider: "codex" },
          { prompt: "Hello" },
          ({ emit, onTool }) => {
            onTool({ type: "tool", id: "a", tool: "Read" });
            emit({ kind: "assistant", text: "Partial" });
            emit({ kind: "assistant", text: " reply" });
            return fail ? Effect.fail(problem("Failed")) : Effect.succeed("session");
          },
          (messages) =>
            Effect.sync(() => {
              replies.push(messages.map((m) => m.text));
            }),
          Effect.succeed(randomUUID()),
        );
        assert.strictEqual(vi.getTimerCount(), 0);
        const snapshot = yield* Stream.runHead(chat.watch);
        assert.deepStrictEqual(Option.getOrThrow(snapshot).activeToolIds, []);
      }
      assert.deepStrictEqual(replies, [
        ["Read", "Partial reply"],
        ["Read", "Partial reply", "Failed"],
      ]);
    }),
);

it.effect("offers only the latest successful human turn's suggestion without saving it", () =>
  Effect.gen(function* () {
    const chat = conversation([]);
    const pull = yield* Stream.toPull(chat.watch);
    yield* pull;
    const predictions: NonNullable<Parameters<Run>[0]["suggestion"]>[] = [];
    const run: Run = ({ suggestion, emit }) =>
      Effect.sync(() => {
        if (suggestion) predictions.push(suggestion);
        emit({ kind: "assistant", text: "Ready" });
        return undefined;
      });
    const save = (messages: readonly Message[]) =>
      Effect.sync(() => {
        assert.deepStrictEqual(
          messages.map((m) => m.text),
          ["Ready"],
        );
      });
    const input = { prompt: "Build", suggestNextPrompt: true } as const;
    yield* chat.runTurn(thread, input, run, save, Effect.succeed("first"));
    const [idle] = yield* pull;
    assert.isFalse(idle.running);
    assert.isUndefined(idle.suggestion);
    predictions[0]!.publish("  Test it  ");
    const [offered] = yield* pull;
    assert.deepStrictEqual(offered.suggestion, { turnId: "first", text: "Test it" });
    assert.deepStrictEqual(offered.messages, []);
    yield* chat.runTurn(thread, input, run, save, Effect.succeed("second"));
    yield* chat.runTurn(thread, { ...input, restart: true }, run, save, Effect.succeed("restart"));
    predictions[1]!.publish("Stale");
    assert.isTrue(predictions[1]!.signal.aborted);
    assert.isUndefined((yield* pull)[0].suggestion);
    yield* chat.runTurn(
      thread,
      { ...input, senderThreadId: thread.id },
      run,
      save,
      Effect.succeed("agent"),
    );
    yield* chat.runTurn(
      { ...thread, parentThreadId: thread.id },
      input,
      run,
      save,
      Effect.succeed("child"),
    );
    yield* chat.runTurn(thread, { prompt: "Off" }, run, save, Effect.succeed("off"));
    assert.strictEqual(predictions.length, 2);
  }),
);

it.effect("discards a buffered suggestion when the turn fails", () =>
  Effect.gen(function* () {
    const chat = conversation([]);
    yield* chat.runTurn(
      thread,
      { prompt: "Build", suggestNextPrompt: true },
      ({ suggestion }) => {
        suggestion?.publish("Test");
        return Effect.fail(problem("Failed"));
      },
      () => Effect.void,
      Effect.succeed("failed"),
    );
    const pull = yield* Stream.toPull(chat.watch);
    const [state] = yield* pull;
    assert.isUndefined(state.suggestion);
    assert.strictEqual(state.messages.at(-1)?.kind, "error");
  }),
);

it.effect("stopping a turn invalidates a prediction even if the provider replies later", () =>
  Effect.gen(function* () {
    const chat = conversation([]);
    const started = yield* Deferred.make<Parameters<Run>[0]>();
    const turn = yield* chat
      .runTurn(
        thread,
        { prompt: "Build", suggestNextPrompt: true },
        (input) => Deferred.succeed(started, input).pipe(Effect.andThen(Effect.never)),
        () => Effect.void,
        Effect.succeed("stopped"),
      )
      .pipe(Effect.forkScoped);
    const { suggestion } = yield* Deferred.await(started);
    yield* chat.interrupt;
    yield* Fiber.join(turn);
    assert.isTrue(suggestion?.signal.aborted);
    suggestion?.publish("Late");
    const pull = yield* Stream.toPull(chat.watch);
    assert.isUndefined((yield* pull)[0].suggestion);
  }),
);
