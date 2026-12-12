import { worktreeSlug, type Message, type Thread } from "@hephaistos/contracts";

export function branchLabel(thread: Thread) {
  return thread.branch === "hephaistos/" + thread.id
    ? "Worktree · " + worktreeSlug(thread.title)
    : thread.branch;
}

export function threadDays(threads: readonly Thread[], query: string, now: Date) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const filter = query.trim().toLocaleLowerCase();
  const groups = new Map<string, Thread[]>();
  for (const thread of threads.toReversed()) {
    if (!thread.title.toLocaleLowerCase().includes(filter)) continue;
    const date = new Date(thread.createdAt);
    const label = date >= today ? "Today" : date >= yesterday ? "Yesterday" : "Earlier";
    const group = groups.get(label);
    if (group) group.push(thread);
    else groups.set(label, [thread]);
  }
  return groups;
}

export function threadAge(createdAt: string, now: Date) {
  const minutes = Math.floor((now.getTime() - Date.parse(createdAt)) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return minutes + "m";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h";
  return Math.floor(minutes / 1440) + "d";
}

type Activity = { id: string; kind: "activity"; events: Message[] };
export type StandaloneMessage = Message & { kind: Exclude<Message["kind"], "file" | "tool"> };

function isStandalone(message: Message): message is StandaloneMessage {
  return message.kind !== "file" && message.kind !== "tool";
}

export function messageRows(messages: readonly Message[]) {
  const rows: (StandaloneMessage | Activity)[] = [];
  for (const message of messages) {
    if (isStandalone(message)) {
      rows.push(message);
      continue;
    }
    const last = rows.at(-1);
    if (last?.kind === "activity") last.events.push(message);
    else rows.push({ id: message.id, kind: "activity", events: [message] });
  }
  return rows;
}

export function activityTitle(events: readonly Message[]) {
  const tools = events.filter((event) => event.kind === "tool").length;
  const files = new Set(events.filter((event) => event.kind === "file").map((event) => event.text))
    .size;
  return [
    files && (files === 1 ? "1 file changed" : files + " files changed"),
    tools && (tools === 1 ? "1 tool call" : tools + " tool calls"),
  ]
    .filter(Boolean)
    .join(" · ");
}
