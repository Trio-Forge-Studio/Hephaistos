import { worktreeSlug, type Message, type Thread } from "@hephaistos/contracts";

export function branchLabel(thread: Thread) {
  return thread.branch === "hephaistos/" + thread.id
    ? "Worktree · " + worktreeSlug(thread.title)
    : thread.branch;
}

export function threadDays(threads: readonly Thread[], query: string, now: Date) {
  const midnight = new Date(now);
  const today = midnight.setHours(0, 0, 0, 0);
  const yesterday = midnight.setDate(midnight.getDate() - 1);
  const filter = query.trim().toLocaleLowerCase();
  const groups = new Map<string, Thread[]>();
  for (let i = threads.length - 1; i >= 0; i--) {
    const thread = threads[i]!;
    if (filter && !thread.title.toLocaleLowerCase().includes(filter)) continue;
    const date = Date.parse(thread.createdAt);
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

function fileName(path: string, fallback = "file") {
  const separator = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return path.slice(separator + 1) || fallback;
}

function commandName(command: string) {
  const script = command.replace(
    /^.*?\b(?:pwsh|powershell|bash|zsh|sh|cmd)(?:\.exe)?["']?\s+(?:-\w+\s+)*?(?:-command|-lc|-c|\/c)\s+/i,
    "",
  );
  const [executable = ""] = script
    .trim()
    .replace(/^["'&\s]+/, "")
    .split(/[\s;"'|]+/, 1);
  return fileName(executable, "command");
}

export type ActionLabel = {
  kind: "command" | "file" | "read" | "edit" | "search" | "tool";
  text: string;
};

function toolLabel(event: Message, running: boolean): ActionLabel {
  if (event.kind === "file") return { kind: "file", text: "Changed " + fileName(event.text) };
  const detail = event.detail?.trim() ?? "";
  switch (event.text) {
    case "Bash":
    case "PowerShell":
    case "Run command":
      return {
        kind: "command",
        text: (running ? "Running " : "Ran ") + commandName(detail),
      };
    case "Read":
      return { kind: "read", text: (running ? "Reading " : "Read ") + fileName(detail) };
    case "Edit":
    case "Write":
    case "Edit files":
      return {
        kind: "edit",
        text:
          (running ? "Editing " : "Requested edits to ") +
          (event.text === "Edit files" ? "files" : fileName(detail)),
      };
    case "ToolSearch":
    case "Glob":
    case "Grep": {
      const area = event.text === "ToolSearch" ? "tools" : event.text === "Glob" ? "files" : "code";
      return {
        kind: "search",
        text: (running ? "Searching " : "Searched ") + area + (detail ? " for " + detail : ""),
      };
    }
    default: {
      const name = event.text.replace(/^mcp__.+?__/, "").replaceAll("_", " ");
      return { kind: "tool", text: (running ? "Calling " : "Called ") + name };
    }
  }
}

const list = new Intl.ListFormat("en");

export function describeActivity(events: readonly Message[], activeToolIds: readonly string[]) {
  const items = events.map((event) => {
    const running = activeToolIds.includes(event.id);
    return { event, running, ...toolLabel(event, running) };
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
  if (command) parts.push("ran " + command + (command === 1 ? " command" : " commands"));
  if (files) parts.push("changed " + files + (files === 1 ? " file" : " files"));
  let others = tool + (files ? 0 : edit);
  if (command && files) others += read + search;
  else {
    if (read) parts.push("read " + read + (read === 1 ? " file" : " files"));
    if (search) parts.push("ran " + search + (search === 1 ? " search" : " searches"));
  }
  if (others)
    parts.push(
      "performed " +
        others +
        (parts.length ? " other" : "") +
        (others === 1 ? " action" : " actions"),
    );
  const text = list.format(parts);
  const kind = parts.length === 1 && !others ? items.at(-1)!.kind : "tool";
  return {
    items,
    title: { kind, text: text.charAt(0).toUpperCase() + text.slice(1), running: false },
  };
}
