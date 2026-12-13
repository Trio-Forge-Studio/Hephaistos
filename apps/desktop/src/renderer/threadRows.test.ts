import { ProjectId, ThreadId, type Thread } from "@hephaistos/contracts";
import { expect, it } from "vitest";

import { describeActivity, branchLabel, messageRows, threadAge, threadDays } from "./threadRows.ts";

it.each([
  ["Fix the underwater shell counter and add a timer", "fix-the-underwater-shell-counter"],
  ["界".repeat(100), "界".repeat(32)],
])("provides a safe legacy label for %s", (title, slug) => {
  const row = thread(title, new Date());
  expect(branchLabel({ ...row, branch: "hephaistos/" + row.id })).toBe("Worktree · " + slug);
});

it("labels only the thread's legacy UUID branch using its title", () => {
  const row = thread("Build / Café: 東京 🧱", new Date());
  expect(branchLabel({ ...row, branch: "hephaistos/" + row.id })).toBe(
    "Worktree · build-café-東京",
  );
  expect(branchLabel({ ...row, branch: "hephaistos/build-2" })).toBe("hephaistos/build-2");
  expect(branchLabel(row)).toBe("main");
});

function thread(title: string, createdAt: Date): Thread {
  return {
    id: ThreadId.make(crypto.randomUUID()),
    projectId: ProjectId.make("game"),
    title,
    provider: "claude",
    defaultModel: null,
    folder: "game",
    branch: "main",
    baseCommit: "abc",
    createdAt: createdAt.toISOString(),
  };
}

it("filters titles without case and lists new threads first across local midnight", () => {
  const now = new Date(2026, 11, 12, 0, 5);
  const earlier = thread("Lobby art", new Date(2026, 11, 10, 23));
  const yesterday = thread("Lobby lighting", new Date(2026, 11, 11, 23, 55));
  const today = thread("Lobby doors", new Date(2026, 11, 12, 0, 1));
  const latest = thread("Main lobby", now);
  const threads = [earlier, yesterday, today, thread("Coins", now), latest];
  expect([...threadDays(threads, " LOBBY ", now)]).toEqual([
    ["Today", [latest, today]],
    ["Yesterday", [yesterday]],
    ["Earlier", [earlier]],
  ]);
  expect(threadAge(yesterday.createdAt, now)).toBe("10m");
  expect(threadAge(latest.createdAt, now)).toBe("now");
  expect(threadDays(threads, "absent", now).size).toBe(0);
});

it("includes both local midnights in a blank search without changing the inputs", () => {
  const now = new Date(2026, 10, 2, 12);
  const yesterday = thread("Lobby", new Date(2026, 10, 1));
  const today = thread("Coins", new Date(2026, 10, 2));
  const latest = thread("Timer", now);
  const threads = [yesterday, today, latest];
  expect([...threadDays(threads, "  ", now)]).toEqual([
    ["Today", [latest, today]],
    ["Yesterday", [yesterday]],
  ]);
  expect(threads).toEqual([yesterday, today, latest]);
  expect(now).toEqual(new Date(2026, 10, 2, 12));
});

it("keeps all tool calls in order and counts repeated edits to a file only once", () => {
  const edits = [
    { id: "1", kind: "tool", text: "Write" },
    { id: "2", kind: "file", text: "src/config.ts" },
    { id: "3", kind: "tool", text: "Edit" },
    { id: "4", kind: "file", text: "src/config.ts" },
  ] as const;
  const failure = { id: "5", kind: "error", text: "Denied" } as const;
  const retry = { id: "6", kind: "tool", text: "Edit" } as const;
  const response = { id: "7", kind: "assistant", text: "Done" } as const;
  expect(messageRows([...edits, failure, retry, response])).toEqual([
    { id: "1", kind: "activity", events: edits },
    failure,
    { id: "6", kind: "activity", events: [retry] },
    response,
  ]);
  expect(describeActivity(edits, []).title.text).toBe("Changed 1 file");
  expect(describeActivity([retry], []).title.text).toBe("Requested edits to file");
});

it("summarizes reads and searches even when older tool calls lack arguments", () => {
  const events = [
    "ToolSearch",
    "Glob",
    "mcp__hephaistos__orchestrator_capabilities",
    "Read",
    "Read",
  ].map((text, index) => ({ id: String(index), kind: "tool" as const, text }));
  expect(describeActivity(events, []).title.text).toBe(
    "Read 2 files, ran 2 searches, and performed 1 other action",
  );
});

it("uses the last still-running call and then summarizes the finished work", () => {
  const commands = Array.from(
    { length: 7 },
    (_, i) => ({ id: String(i), kind: "tool", text: "Bash", detail: "git status" }) as const,
  );
  const events = [
    ...commands,
    { id: "read", kind: "tool", text: "Read", detail: "D:\\game\\src\\counter.ts" },
    { id: "edit", kind: "tool", text: "Edit files" },
    { id: "a", kind: "file", text: "src/counter.ts" },
    { id: "b", kind: "file", text: "src/config.ts" },
    { id: "search", kind: "tool", text: "ToolSearch" },
  ] as const;
  expect(describeActivity(events, ["0", "read"]).title.text).toBe("Reading counter.ts");
  expect(describeActivity(events, ["0"]).title.text).toBe("Running git");
  expect(describeActivity(events, []).title.text).toBe(
    "Ran 7 commands, changed 2 files, and performed 2 other actions",
  );
});

it.each([
  [
    "Run command",
    '"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "Resolve-Path ."',
    "Running Resolve-Path",
    "Ran Resolve-Path",
  ],
  ["Bash", "bash -lc 'ls src'", "Running ls", "Ran ls"],
  ["PowerShell", '& "C:\\tools/bin\\rg.exe" src | sort', "Running rg.exe", "Ran rg.exe"],
  ["Bash", "/bin/ arg", "Running command", "Ran command"],
  ["Read", "src/counter.ts", "Reading counter.ts", "Read counter.ts"],
  ["Read", " src/ ", "Reading file", "Read file"],
  ["Edit", " D:\\game/src/init.ts ", "Editing init.ts", "Requested edits to init.ts"],
  ["Edit files", "src/init.ts", "Editing files", "Requested edits to files"],
  ["Glob", "**/*.ts", "Searching files for **/*.ts", "Searched files for **/*.ts"],
  ["ToolSearch", "", "Searching tools", "Searched tools"],
  ["mcp__hephaistos__studio_query", "", "Calling studio query", "Called studio query"],
])("labels active and completed %s calls", (text, detail, live, past) => {
  const events = [{ id: "call", kind: "tool", text, detail }] as const;
  expect(describeActivity(events, ["call"]).title).toMatchObject({ text: live, running: true });
  expect(describeActivity(events, ["other"]).title).toMatchObject({ text: past, running: false });
});

it("preserves spaces in changed file names", () => {
  const events = [{ id: "change", kind: "file", text: "src/init.ts " }] as const;
  expect(describeActivity(events, []).title.text).toBe("Changed init.ts ");
});
