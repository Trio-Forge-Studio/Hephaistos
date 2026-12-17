import { messagesAtom, registry, type Messages } from "./i18n/runtime.ts";
import { worktreeSlug, type Message, type Thread } from "@rofoundry/contracts";

export function branchLabel(thread: Thread) {
  return thread.branch === "rofoundry/" + thread.id
    ? registry.get(messagesAtom).threads.worktree(worktreeSlug(thread.title))
    : thread.branch;
}

export function threadDays(
  threads: readonly Thread[],
  query: string,
  now: Date,
  messages = registry.get(messagesAtom),
) {
  const t = messages.threads;
  const midnight = new Date(now);
  const today = midnight.setHours(0, 0, 0, 0);
  const yesterday = midnight.setDate(midnight.getDate() - 1);
  const filter = query.trim().toLocaleLowerCase(messages.tag);
  const groups = new Map<string, Thread[]>();
  for (let i = threads.length - 1; i >= 0; i--) {
    const thread = threads[i]!;
    if (filter && !thread.title.toLocaleLowerCase(messages.tag).includes(filter)) continue;
    const date = Date.parse(thread.createdAt);
    const label = date >= today ? t.today : date >= yesterday ? t.yesterday : t.earlier;
    const group = groups.get(label);
    if (group) group.push(thread);
    else groups.set(label, [thread]);
  }
  return groups;
}

export function threadAge(createdAt: string, now: Date, messages = registry.get(messagesAtom)) {
  const { age } = messages.threads;
  const minutes = Math.floor((now.getTime() - Date.parse(createdAt)) / 60_000);
  if (minutes < 1) return age.now;
  if (minutes < 60) return minutes + age.minute;
  if (minutes < 1440) return Math.floor(minutes / 60) + age.hour;
  return Math.floor(minutes / 1440).toLocaleString(messages.tag) + age.day;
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

function fileName(path: string, fallback: string) {
  const separator = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return path.slice(separator + 1) || fallback;
}

function commandName(command: string, fallback: string) {
  const script = command.replace(
    /^.*?\b(?:pwsh|powershell|bash|zsh|sh|cmd)(?:\.exe)?["']?\s+(?:-\w+\s+)*?(?:-command|-lc|-c|\/c)\s+/i,
    "",
  );
  const [executable = ""] = script
    .trim()
    .replace(/^["'&\s]+/, "")
    .split(/[\s;"'|]+/, 1);
  return fileName(executable, fallback);
}

export type ActionLabel = {
  kind: "command" | "file" | "read" | "edit" | "search" | "tool";
  text: string;
};

function toolLabel(
  event: Message,
  running: boolean,
  t: Messages["threads"]["activity"],
): ActionLabel {
  if (event.kind === "file") return { kind: "file", text: t.changed(fileName(event.text, t.file)) };
  const detail = event.detail?.trim() ?? "";
  switch (event.text) {
    case "Bash":
    case "PowerShell":
    case "Run command":
      return {
        kind: "command",
        text: t.command(commandName(detail, t.commandFallback), running),
      };
    case "Read":
      return { kind: "read", text: t.read(fileName(detail, t.file), running) };
    case "Edit":
    case "Write":
    case "Edit files":
      return {
        kind: "edit",
        text: t.edit(event.text === "Edit files" ? t.files : fileName(detail, t.file), running),
      };
    case "ToolSearch":
    case "Glob":
    case "Grep": {
      const area = t.areas[event.text];
      return {
        kind: "search",
        text: t.search(area, detail, running),
      };
    }
    default: {
      const name = event.text.replace(/^mcp__.+?__/, "").replaceAll("_", " ");
      return { kind: "tool", text: t.call(name, running) };
    }
  }
}

export function describeActivity(
  events: readonly Message[],
  activeToolIds: readonly string[],
  messages = registry.get(messagesAtom),
) {
  const t = messages.threads.activity;
  const items = events.map((event) => {
    const running = activeToolIds.includes(event.id);
    return { event, running, ...toolLabel(event, running, t) };
  });
  const live = items.findLast((item) => item.running);
  if (live || items.length === 1) return { items, title: live ?? items[0]! };
  const changed = new Set<string>();
  const counts = { command: 0, read: 0, search: 0, edit: 0, tool: 0 };
  for (const { kind, event } of items) {
    if (kind === "file") changed.add(event.text);
    else counts[kind]++;
  }
  const { command, read, search, edit, tool } = counts;
  const files = changed.size;
  const parts: string[] = [];
  if (command) parts.push(t.commands(command));
  if (files) parts.push(t.changes(files));
  let others = tool + (files ? 0 : edit);
  if (command && files) others += read + search;
  else {
    if (read) parts.push(t.reads(read));
    if (search) parts.push(t.searches(search));
  }
  if (others) parts.push(t.actions(others, parts.length > 0));
  const text = new Intl.ListFormat(messages.tag).format(parts);
  const kind = parts.length === 1 && !others ? items.at(-1)!.kind : "tool";
  return {
    items,
    title: { kind, text: text.charAt(0).toUpperCase() + text.slice(1), running: false },
  };
}
