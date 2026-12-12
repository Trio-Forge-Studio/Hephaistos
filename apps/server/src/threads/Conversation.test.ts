import { randomUUID } from "node:crypto";

import { assert, it } from "@effect/vitest";
import { type Message, ProjectId, ThreadId } from "@hephaistos/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { conversation, type Run } from "./Conversation.ts";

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
        {
          id: ThreadId.make(randomUUID()),
          projectId: ProjectId.make("game"),
          provider: "claude",
          title: "Test",
          defaultModel: null,
          folder: "game",
          branch: "main",
          baseCommit: "test",
          createdAt: "today",
        },
        "Hello",
        (input) => Deferred.succeed(started, input).pipe(Effect.andThen(Effect.never)),
        () => Effect.void,
        Effect.succeed("prompt-id"),
      );
      yield* Effect.forkScoped(turn);
      const { emit } = yield* Deferred.await(started);
      emit({ kind: "assistant", text: "One" });
      const [first] = yield* slow;
      assert.strictEqual(first.append, "");
      assert.deepStrictEqual(
        first.messages.map((m) => m.text),
        ["Hello", "One"],
      );

      emit({ kind: "assistant", text: " two" });
      const late = yield* Stream.toPull(chat.watch);
      const [snapshot] = yield* late;
      assert.strictEqual(snapshot.append, "");
      assert.strictEqual(snapshot.messages.length, history.length + 2);
      assert.strictEqual(snapshot.messages.at(-1)?.text, "One two");

      emit({ kind: "tool", text: "Edit" });
      emit({ kind: "assistant", text: "Done" });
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
      const [continued] = yield* slow;
      assert.strictEqual(continued.append, " 🚀");
      assert.deepStrictEqual(continued.messages, []);
      yield* chat.interrupt;
    }),
);
