import { randomUUID } from "node:crypto";

import {
  type Conversation,
  type Message,
  type Permission,
  type Thread,
  type ThreadStatus,
  type ThreadId,
  type TurnOptions,
  ThreadError,
} from "@rofoundry/contracts";
import { logFailure } from "@rofoundry/contracts/diagnostics";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import type { AgentEvent, AgentInput } from "../agents/Agent.ts";
import { outcome } from "./Delegation.ts";

export type Activity = {
  thread: Thread;
  status: ThreadStatus;
};

export type Prompt = {
  readonly prompt: string;
  readonly restart?: boolean;
  readonly senderThreadId?: ThreadId;
};

export function promptMessage(id: string, { prompt, senderThreadId, restart }: Prompt): Message {
  if (restart) return { id, kind: "notice", text: "Continuing after the server restarted." };
  return { id, kind: "user", text: prompt, ...(senderThreadId && { senderThreadId }) };
}

export type Run = (
  input: TurnOptions &
    Prompt & {
      readonly suggestion?: NonNullable<AgentInput["suggestion"]>;
      readonly thread: Thread;
      readonly sessionId: string | undefined;
      readonly onSession?: (id: string) => void;
      readonly onSettled?: () => void;
      readonly onTool: (event: Extract<AgentEvent, { type: "tool" | "toolCompleted" }>) => void;
      readonly emit: (message: Omit<Message, "id">) => void;
      readonly ask: (permission: Omit<Permission, "id">, signal?: AbortSignal) => Promise<boolean>;
    },
) => Effect.Effect<string | undefined, Error>;

export const problem = (reason: string) => new ThreadError({ reason });

function promptPrediction(
  turnId: string,
  show: (hint: NonNullable<Conversation["suggestion"]>) => void,
) {
  const controller = new AbortController();
  let hint: Conversation["suggestion"];
  return {
    signal: controller.signal,
    abort: () => controller.abort(),
    value: () => (controller.signal.aborted ? undefined : hint),
    publish(value: string) {
      const text = value.trim();
      if (controller.signal.aborted || hint || !text || text.startsWith("Delegated task")) return;
      hint = { turnId, text };
      show(hint);
    },
  };
}

const assistantBatchMs = 50;

export function conversation(
  history: ReadonlyArray<Message>,
  previousSession?: string,
  before: string | null = null,
  earlierUsage?: Conversation["earlierUsage"],
  onActivity?: (activity: Activity | undefined) => void,
) {
  let sessionId = previousSession;
  let state: Conversation = {
    messages: history,
    activeToolIds: [],
    running: false,
    permission: null,
    before,
    ...(earlierUsage ? { earlierUsage } : {}),
  };
  let active: Deferred.Deferred<void> | undefined;
  let decide: ((allow: boolean) => void) | undefined;
  const listeners = new Set<(state: Conversation) => void>();
  const update = (patch: Partial<Conversation>) => {
    state = { ...state, ...patch };
    for (const publish of listeners) publish(state);
  };
  const publishMessage = (message: Omit<Message, "id">) => {
    const last = state.messages.at(-1);
    const messages =
      last?.kind === "assistant" && message.kind === "assistant"
        ? state.messages.with(state.messages.length - 1, {
            ...last,
            text: last.text + message.text,
          })
        : [...state.messages, { ...message, id: randomUUID() }];
    update({ messages });
  };

  let pendingText = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    const text = pendingText;
    pendingText = "";
    publishMessage({ kind: "assistant", text });
  };
  const emit = (message: Omit<Message, "id">) => {
    if (message.kind !== "assistant") {
      flush();
      publishMessage(message);
    } else if (message.text) {
      pendingText += message.text;
      timer ??= setTimeout(flush, assistantBatchMs);
    }
  };

  const firstWatcher = Deferred.makeUnsafe<void>();
  const watch = Stream.callback<Conversation>(
    (queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const publish = (value: Conversation) => Queue.offerUnsafe(queue, value);
          listeners.add(publish);
          Deferred.doneUnsafe(firstWatcher, Effect.void);
          publish(state);
          return publish;
        }),
        (publish) => Effect.sync(() => listeners.delete(publish)),
      ),
    { bufferSize: 1, strategy: "sliding" },
  ).pipe(
    Stream.mapAccum(
      () => ({ count: 0, textLength: 0 }),
      ({ count, textLength }, current) => {
        const { messages } = current;
        const append = count === 0 ? "" : messages[count - 1]!.text.slice(textLength);
        const next = { count: messages.length, textLength: messages.at(-1)?.text.length ?? 0 };
        return [next, [{ ...current, append, messages: count ? messages.slice(count) : messages }]];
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

  let prediction: ReturnType<typeof promptPrediction> | undefined;
  let generation = 0;
  const interrupt = Effect.sync(() => {
    generation++;
    prediction?.abort();
    if (state.suggestion) update({ suggestion: undefined });
    flush();
    if (active) Deferred.doneUnsafe(active, Effect.void);
    decide?.(false);
  });

  const admission = Semaphore.makeUnsafe(1);
  let tail: Deferred.Deferred<void> | undefined;
  const runTurn = (
    thread: Thread,
    input: Prompt & { suggestNextPrompt?: true },
    run: Run,
    save: (
      messages: ReadonlyArray<Message>,
      sessionId: string | undefined,
      resumable: boolean,
    ) => Effect.Effect<void, ThreadError>,
    record: Effect.Effect<string, ThreadError>,
    queued?: () => void,
  ) =>
    Effect.gen(function* () {
      const submitted = generation;
      const done = Deferred.makeUnsafe<void>();
      const { promptId, previous } = yield* admission.withPermits(1)(
        Effect.gen(function* () {
          if (tail && !queued)
            return yield* problem("Wait for this turn to finish or stop it first.");
          const entry = { previous: tail, promptId: yield* record };
          tail = done;
          return entry;
        }),
      );
      if (previous) {
        queued?.();
        yield* Deferred.await(previous);
      }
      const controller = Deferred.makeUnsafe<void>();
      active = controller;
      if (previous && submitted !== generation) Deferred.doneUnsafe(controller, Effect.void);
      const receiving = () => active === controller && !Deferred.isDoneUnsafe(controller);
      const calls = new Map<string, string>();
      const offset = state.messages.length + 1;
      const updateTurn = (patch: Partial<Conversation>, idle?: "done" | "failed") => {
        update(patch);
        const status = state.permission ? "waiting" : state.running ? "working" : idle;
        onActivity?.(status && { thread, status });
      };
      prediction?.abort();
      const { suggestNextPrompt, ...prompt } = input;
      const pending =
        suggestNextPrompt && !thread.parentThreadId && !input.senderThreadId && !input.restart
          ? promptPrediction(promptId, (suggestion) => {
              if (!state.running) update({ suggestion });
            })
          : undefined;
      prediction = pending;
      updateTurn({
        suggestion: undefined,
        running: true,
        messages: [...state.messages, promptMessage(promptId, input)],
      });
      let phase: "starting" | "running" | "settled" | "interrupted" = "starting";
      const ask = (request: Omit<Permission, "id">, signal?: AbortSignal) =>
        new Promise<boolean>((resolve) => {
          if (signal?.aborted || !receiving() || decide) {
            resolve(false);
            return;
          }
          const cancel = () => decide?.(false);
          signal?.addEventListener("abort", cancel, { once: true });
          decide = (answer) => {
            signal?.removeEventListener("abort", cancel);
            decide = undefined;
            updateTurn({ permission: null });
            resolve(answer);
          };
          flush();
          updateTurn({ permission: { ...request, id: randomUUID() } });
        });
      const execute = Effect.suspend(() =>
        receiving()
          ? run({
              thread,
              ...prompt,
              ...(pending && { suggestion: pending }),
              sessionId,
              onSession: (id) => {
                if (receiving() && id.trim()) {
                  sessionId = id;
                  if (phase === "starting") phase = "running";
                }
              },
              onSettled: () => {
                phase = "settled";
              },
              onTool: (event) => {
                if (!receiving()) return;
                flush();
                if (event.type === "toolCompleted") {
                  if (calls.delete(event.id)) update({ activeToolIds: [...calls.values()] });
                  return;
                }
                const id = randomUUID();
                calls.set(event.id, id);
                const message: Message = {
                  id,
                  kind: "tool",
                  text: event.tool,
                  ...(event.detail && { detail: event.detail }),
                };
                update({
                  messages: [...state.messages, message],
                  activeToolIds: [...calls.values()],
                });
              },
              emit: (message) => {
                if (receiving()) emit(message);
              },
              ask,
            })
          : Effect.undefined,
      );
      return yield* execute.pipe(
        Effect.tapCause(logFailure("agent.failed")),
        Effect.withSpan(`Agent.turn.${thread.provider}`, { attributes: { threadId: thread.id } }),
        Effect.tap((id) =>
          Effect.sync(() => {
            if (id) sessionId = id;
            phase = "settled";
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            phase = "settled";
            if (!Deferred.isDoneUnsafe(controller)) emit({ kind: "error", text: error.message });
          }),
        ),
        Effect.raceFirst(Deferred.await(controller)),
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            if (phase === "running" && receiving() && !decide) phase = "interrupted";
            Deferred.doneUnsafe(controller, Effect.void);
          }),
        ),
        Effect.ensuring(
          Effect.gen(function* () {
            flush();
            decide?.(false);
            if (!Deferred.doneUnsafe(controller, Effect.void)) {
              emit({ kind: "notice", text: "Turn stopped." });
            }
            if (calls.size) update({ activeToolIds: [] });
            const messages = state.messages.slice(offset);
            const idle = yield* save(
              messages,
              sessionId,
              phase === "interrupted" && !messages.some((m) => m.kind === "error"),
            ).pipe(
              Effect.match({
                onFailure: (error) => {
                  emit({ kind: "error", text: error.reason });
                  return "failed" as const;
                },
                onSuccess: (): "done" | "failed" | undefined => {
                  if (phase !== "settled") return undefined;
                  const { status } = outcome(messages);
                  return status === "completed" ? "done" : status === "failed" ? status : undefined;
                },
              }),
            );
            active = undefined;
            if (idle !== "done" || tail !== done) pending?.abort();
            if (tail === done) {
              tail = undefined;
              updateTurn({ running: false, suggestion: pending?.value() }, idle);
            }
            Deferred.doneUnsafe(done, Effect.void);
          }),
        ),
      );
    });
  const awaitFirstWatcher = Deferred.await(firstWatcher).pipe(Effect.timeoutOption("10 seconds"));
  return { watch, runTurn, interrupt, respond, awaitFirstWatcher };
}
