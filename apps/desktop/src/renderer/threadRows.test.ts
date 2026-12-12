import { ProjectId, ThreadId, type Thread } from "@hephaistos/contracts";
import { expect, it } from "vitest";

import { activityTitle, branchLabel, messageRows, threadAge, threadDays } from "./threadRows.ts";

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
  expect(activityTitle(edits)).toBe("1 file changed · 2 tool calls");
  expect(activityTitle([retry])).toBe("1 tool call");
});
