import {
  threadMentions,
  type Mentionable,
  type Message,
  type ThreadId,
} from "@hephaistos/contracts";

export function outcome(messages: readonly Message[]) {
  const end = messages.findLast(
    ({ kind }) => kind === "assistant" || kind === "error" || kind === "notice",
  );
  if (end?.kind === "error") return { status: "failed", error: end.text } as const;
  if (end?.kind === "notice" && end.text === "Turn stopped.")
    return { status: "interrupted" } as const;
  return {
    status: "completed",
    result: messages.findLast((m) => m.kind === "assistant")?.text ?? null,
  } as const;
}

export function withMentions(prompt: string, peers: readonly Mentionable[]) {
  const mentioned = new Map(
    threadMentions(prompt, peers).flatMap(({ threads }) =>
      threads.map(({ id, title }) => [id, title] as const),
    ),
  );
  if (!mentioned.size) return prompt;
  const lines = Array.from(mentioned, ([id, title]) => `- @${title}: ${id}`);
  return `${prompt}\n\nMentioned threads. Read one with thread_read and its threadId:\n${lines.join("\n")}`;
}

const inlineBytes = 16_000;

export function completionPrompt(child: ThreadId, result: ReturnType<typeof outcome>) {
  const label = `Delegated task ${child} [${result.status}]`;
  const body = result.error ?? result.result;
  if (!body) return label;
  const detail = `${label}\n${body}`;
  return Buffer.byteLength(detail) <= inlineBytes
    ? detail
    : `${label}. Use task_status with threadId ${child} to read the full result.`;
}

export interface Task {
  readonly parentId: ThreadId;
  readonly continuation: Task | undefined;
  remaining: number;
  notify: boolean;
}

export function delegations() {
  const tasks = new Map<ThreadId, Task>();
  const running = new Map<ThreadId, Task>();
  const stop = (parent: ThreadId) => {
    for (const task of tasks.values()) {
      if (task.parentId === parent) task.notify = false;
    }
  };
  return {
    start(child: ThreadId, parentId: ThreadId) {
      const continuation = running.get(parentId);
      if (continuation) continuation.remaining++;
      const task = { parentId, continuation, remaining: 1, notify: true };
      tasks.set(child, task);
      return task;
    },
    enter(id: ThreadId, task: Task) {
      running.set(id, task);
    },
    finish(id: ThreadId, task: Task, succeeded: boolean) {
      running.delete(id);
      if (task.remaining === 0) return undefined;
      task.remaining--;
      if (succeeded && task.remaining > 0) return "waiting";
      if (!succeeded) stop(id);
      task.remaining = 0;
      return "finished";
    },
    stop,
    release: (id: ThreadId) => tasks.delete(id),
    has: (id: ThreadId) => tasks.has(id),
  };
}
