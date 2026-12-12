import { randomUUID } from "node:crypto";

import {
  type Conversation,
  type Message,
  type Permission,
  type Thread,
  ThreadError,
} from "@hephaistos/contracts";
import * as Deferred from "effect/Deferred";
import type * as Scope from "effect/Scope";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

export type Run = (input: {
  readonly thread: Thread;
  readonly prompt: string;
  readonly model?: string;
  readonly sessionId: string | undefined;

  readonly emit: (message: Omit<Message, "id">) => void;
  readonly ask: (permission: Omit<Permission, "id">, signal?: AbortSignal) => Promise<boolean>;
}) => Effect.Effect<string | undefined, Error>;

export const problem = (reason: string) => new ThreadError({ reason });

export function conversation(history: ReadonlyArray<Message>, previousSession?: string) {
  let sessionId = previousSession;
  let state: Conversation = { messages: history, running: false, permission: null };
  let active: Deferred.Deferred<void> | undefined;
  let decide: ((allow: boolean) => void) | undefined;
  const listeners = new Set<(state: Conversation) => void>();
  const update = (patch: Partial<Conversation>) => {
    state = { ...state, ...patch };
    for (const publish of listeners) publish(state);
  };
  const emit = (message: Omit<Message, "id">) => {
    const last = state.messages.at(-1);
    const messages =
      last?.kind === "assistant" && message.kind === "assistant"
        ? [...state.messages.slice(0, -1), { ...last, text: last.text + message.text }]
        : [...state.messages, { ...message, id: randomUUID() }];
    update({ messages });
  };

  const watch = Stream.callback<Conversation>(
    (queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const publish = (value: Conversation) => Queue.offerUnsafe(queue, value);
          listeners.add(publish);
          publish(state);
          return publish;
        }),
        (publish) => Effect.sync(() => listeners.delete(publish)),
      ),
    { bufferSize: 1, strategy: "sliding" },
  ).pipe(
    Stream.mapAccum(
      (): ReadonlyArray<Message> => [],
      (previous, current) => {
        const last = previous.length - 1;
        const offset =
          last >= 0 && previous[last] !== current.messages[last] ? last : previous.length;
        const messages = offset === 0 ? current.messages : current.messages.slice(offset);
        return [current.messages, [{ ...current, offset, messages }]];
      },
    ),
  );

  const respond = (id: string, allow: boolean) =>
    Effect.suspend(() => {
      if (!decide || state.permission?.id !== id)
        return Effect.fail(problem("This permission request has expired."));
      decide(allow);
      return Effect.void;
    });

  const interrupt = Effect.sync(() => {
    if (active) Deferred.doneUnsafe(active, Effect.void);
    decide?.(false);
  });

  const start = (
    lifetime: Scope.Scope,
    thread: Thread,
    prompt: string,
    run: Run,
    save: (
      messages: ReadonlyArray<Message>,
      sessionId: string | undefined,
    ) => Effect.Effect<void, ThreadError>,
    record: Effect.Effect<void, ThreadError>,
  ) =>
    Effect.gen(function* () {
      if (active) return yield* problem("Wait for this turn to finish or stop it first.");
      const controller = Deferred.makeUnsafe<void>();
      active = controller;
      yield* record.pipe(
        Effect.onError(() =>
          Effect.sync(() => {
            active = undefined;
          }),
        ),
      );
      const offset = state.messages.length + 1;
      update({
        running: true,
        messages: [...state.messages, { id: randomUUID(), kind: "user", text: prompt }],
      });
      const ask = (request: Omit<Permission, "id">, signal?: AbortSignal) =>
        new Promise<boolean>((resolve) => {
          if (
            signal?.aborted ||
            Deferred.isDoneUnsafe(controller) ||
            active !== controller ||
            decide
          ) {
            resolve(false);
            return;
          }
          const cancel = () => decide?.(false);
          signal?.addEventListener("abort", cancel, { once: true });
          decide = (answer) => {
            signal?.removeEventListener("abort", cancel);
            decide = undefined;
            update({ permission: null });
            resolve(answer);
          };
          update({ permission: { ...request, id: randomUUID() } });
        });
      const turn = run({
        thread,
        prompt,
        sessionId,
        emit: (message) => {
          if (active === controller && !Deferred.isDoneUnsafe(controller)) emit(message);
        },
        ask,
      }).pipe(
        Effect.tap((id) =>
          Effect.sync(() => {
            if (id) sessionId = id;
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            if (!Deferred.isDoneUnsafe(controller)) emit({ kind: "error", text: error.message });
          }),
        ),
        Effect.raceFirst(Deferred.await(controller)),
        Effect.ensuring(
          Effect.gen(function* () {
            decide?.(false);
            if (Deferred.isDoneUnsafe(controller)) emit({ kind: "notice", text: "Turn stopped." });
            yield* save(state.messages.slice(offset), sessionId).pipe(
              Effect.catch((error) =>
                Effect.sync(() => emit({ kind: "error", text: error.reason })),
              ),
            );
            active = undefined;
            update({ running: false });
          }),
        ),
      );
      return yield* Effect.forkIn(turn.pipe(Effect.interruptible), lifetime).pipe(Effect.asVoid);
    });
  return { watch, start, interrupt, respond };
}
