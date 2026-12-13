import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ProjectId } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import { expect, it, onTestFinished } from "vitest";

import { changes } from "../threads/Changes.ts";
import { cleanup, create, rename, verify, WorktreeError } from "./Worktrees.ts";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: "pipe" }).trim();

function fixture() {
  const dataDirectory = mkdtempSync(join(tmpdir(), "worktree & test "));
  onTestFinished(() => rmSync(dataDirectory, { recursive: true, force: true, maxRetries: 3 }));
  const folder = join(dataDirectory, "game");
  mkdirSync(folder);
  git(folder, "init", "-b", "main");
  git(folder, "config", "user.name", "Test");
  git(folder, "config", "user.email", "test@example.invalid");
  git(folder, "config", "commit.gpgSign", "false");
  writeFileSync(join(folder, "game.txt"), "base");
  writeFileSync(join(folder, ".gitignore"), "ignored.txt\n");
  git(folder, "add", ".");
  git(folder, "commit", "-m", "base");
  const project = {
    id: ProjectId.make(randomUUID()),
    name: "Game",
    icon: { kind: "automatic" as const },
    defaultModel: null,
    defaultProvider: null,
    defaultEffort: null,
    createdAt: "",
    folder,
  };
  return {
    dataDirectory,
    project,
    title: "Fix: Lobby / Doors?!",
    threadId: randomUUID(),
    prepare: () => Effect.void,
  };
}

const run = Effect.runPromise;
const gitTimeout = { timeout: 20_000 };

it("keeps simultaneous generated names on distinct branches", gitTimeout, async () => {
  const first = { ...fixture(), title: "thread" };
  const second = { ...first, threadId: randomUUID() };
  const [a, b] = await Promise.all([run(create(first)), run(create(second))]);
  const inputs = [
    { ...first, worktree: a },
    { ...second, worktree: b },
  ];
  const branches = await Promise.all(
    inputs.map(async (input) => {
      let saved = "";
      await run(
        rename(input, "Shared title", (branch) =>
          Effect.sync(() => {
            saved = branch;
          }),
        ),
      );
      await run(verify({ ...input, worktree: { ...input.worktree, branch: saved } }));
      return saved;
    }),
  );
  expect(branches.toSorted()).toEqual(["hephaistos/shared-title", "hephaistos/shared-title-2"]);
});

it(
  "renames the checked out branch without touching edits or an existing ref",
  gitTimeout,
  async () => {
    const owner = { ...fixture(), title: "thread" };
    const tree = await run(create(owner));
    const repo = owner.project.folder;
    git(repo, "branch", "hephaistos/counter-updates");
    git(tree.folder, "commit", "--allow-empty", "-m", "in progress");
    writeFileSync(join(tree.folder, "game.txt"), "unsaved");
    let saved = tree.branch;
    await run(
      rename({ ...owner, worktree: tree }, "Counter updates", (branch) =>
        Effect.sync(() => {
          saved = branch;
        }),
      ),
    );
    expect(saved).toBe("hephaistos/counter-updates-2");
    expect(git(repo, "rev-parse", "hephaistos/counter-updates")).toBe(tree.baseCommit);
    expect(git(tree.folder, "log", "-1", "--format=%s")).toBe("in progress");
    expect(readFileSync(join(tree.folder, "game.txt"), "utf8")).toBe("unsaved");
    const worktree = { ...tree, branch: saved };
    expect(await run(verify({ ...owner, worktree }))).toEqual(worktree);
  },
);

it(
  "restores the original branch if saving fails and refuses a switched checkout",
  gitTimeout,
  async () => {
    const owner = fixture();
    const worktree = await run(create(owner));
    const input = { ...owner, worktree };
    const failure = new Error("storage unavailable");
    expect(await run(Effect.flip(rename(input, "New name", () => Effect.fail(failure))))).toBe(
      failure,
    );
    expect(await run(verify(input))).toEqual(worktree);
    git(worktree.folder, "switch", "-c", "manual");
    expect(await run(Effect.flip(rename(input, "New name", () => Effect.void)))).toBeInstanceOf(
      WorktreeError,
    );
    expect(git(worktree.folder, "branch", "--show-current")).toBe("manual");
    expect(git(worktree.folder, "branch", "--list", "hephaistos/new-name")).toBe("");
  },
);

it(
  "isolates concurrent checkouts from dirty project files and reopens edited threads",
  gitTimeout,
  async () => {
    const first = fixture();
    const second = { ...first, threadId: randomUUID() };
    const main = first.project.folder;
    writeFileSync(join(main, "game.txt"), "dirty");
    const [a, b] = await Promise.all([run(create(first)), run(create(second))]);
    expect(a.baseCommit).toBe(git(main, "rev-parse", "HEAD"));
    expect([a.branch, b.branch].toSorted()).toEqual([
      "hephaistos/fix-lobby-doors",
      "hephaistos/fix-lobby-doors-2",
    ]);
    expect(git(a.folder, "branch", "--show-current")).toBe(a.branch);
    expect(git(b.folder, "branch", "--show-current")).toBe(b.branch);
    expect(a.folder).toBe(join(await realpath(first.dataDirectory), "worktrees", first.threadId));
    writeFileSync(join(a.folder, "game.txt"), "thread");
    writeFileSync(join(a.folder, "new.txt"), "untracked");
    writeFileSync(join(a.folder, "ignored.txt"), "private");
    const preview = await run(changes(a));
    expect(preview).toContain("+thread");
    expect(preview).toContain("new.txt");
    expect(preview).not.toContain("ignored.txt");
    expect(await run(changes(b))).toBe("");
    expect(readFileSync(join(b.folder, "game.txt"), "utf8")).toBe("base");
    expect(readFileSync(join(main, "game.txt"), "utf8")).toBe("dirty");
    expect(await run(verify({ ...first, worktree: { ...a } }))).toEqual(a);
    expect(await run(Effect.flip(verify({ ...second, worktree: a })))).toBeInstanceOf(
      WorktreeError,
    );
    expect(await run(Effect.flip(cleanup({ ...first, worktree: a })))).toBeInstanceOf(
      WorktreeError,
    );
    expect(readFileSync(join(a.folder, "game.txt"), "utf8")).toBe("thread");
  },
);

it(
  "rolls back failed preparation and failed registration and allows retry",
  gitTimeout,
  async () => {
    const owner = fixture();
    const error = await run(
      Effect.flip(
        create({ ...owner, prepare: () => Effect.fail(new WorktreeError({ message: "setup" })) }),
      ),
    );
    expect(error).toBeInstanceOf(WorktreeError);
    expect(error.message).toBe("setup");
    const worktree = await run(create(owner));
    expect(worktree.branch).toBe("hephaistos/fix-lobby-doors");
    expect(await run(Effect.flip(cleanup({ ...owner, worktree: { ...worktree } })))).toBeInstanceOf(
      WorktreeError,
    );
    await run(cleanup({ ...owner, worktree }));
    expect(existsSync(worktree.folder)).toBe(false);
    expect(git(owner.project.folder, "branch", "--list", worktree.branch)).toBe("");
    expect(git(owner.project.folder, "worktree", "list", "--porcelain")).not.toContain(
      owner.threadId,
    );
  },
);

it.each(["ignored.txt", "untracked.txt"])("keeps %s after preparation fails", async (name) => {
  const owner = fixture();
  let path = "";
  const prepare = (folder: string) => {
    path = join(folder, name);
    writeFileSync(path, "keep");
    return Effect.fail(new WorktreeError({ message: "setup" }));
  };
  expect(await run(Effect.flip(create({ ...owner, prepare })))).toBeInstanceOf(WorktreeError);
  expect(readFileSync(path, "utf8")).toBe("keep");
});

it(
  "rejects foreign repositories, switched branches and committed changes during cleanup",
  gitTimeout,
  async () => {
    const owner = fixture();
    const worktree = await run(create(owner));
    const input = { ...owner, worktree };
    const foreign = { ...input, project: fixture().project };
    expect(await run(Effect.flip(verify(foreign)))).toBeInstanceOf(WorktreeError);
    expect(await run(Effect.flip(cleanup(foreign)))).toBeInstanceOf(WorktreeError);
    git(worktree.folder, "switch", "-c", "other");
    expect(await run(Effect.flip(verify(input)))).toBeInstanceOf(WorktreeError);
    git(worktree.folder, "switch", worktree.branch);
    git(worktree.folder, "commit", "--allow-empty", "-m", "keep");
    expect(await run(verify(input))).toEqual(worktree);
    expect(await run(Effect.flip(cleanup(input)))).toBeInstanceOf(WorktreeError);
    expect(git(worktree.folder, "log", "-1", "--format=%s")).toBe("keep");
  },
);

it("rejects path traversal before setup", gitTimeout, async () => {
  expect(await run(Effect.flip(create({ ...fixture(), threadId: "../game" })))).toBeInstanceOf(
    WorktreeError,
  );
});

it.each([
  ["Ｎｕｌ", "thread-nul"],
  ["Crème / 東京 🧱", "crème-東京"],
  ["..@{ /\\~?:*[]^ 🧱", "thread"],
])("checks out a usable branch for %s", gitTimeout, async (title, slug) => {
  const tree = await run(create({ ...fixture(), title }));
  expect(git(tree.folder, "branch", "--show-current")).toBe("hephaistos/" + slug);
});

it("preserves existing branches and accepts the original UUID checkout", gitTimeout, async () => {
  const owner = fixture();
  const repo = owner.project.folder;
  const taken = "hephaistos/fix-lobby-doors";
  git(repo, "branch", taken);
  git(repo, "branch", taken + "-2/old");
  const original = git(repo, "rev-parse", taken);
  git(repo, "commit", "--allow-empty", "-m", "next");
  const tree = await run(create(owner));
  expect(tree.branch).toBe(taken + "-3");
  expect(git(repo, "rev-parse", taken)).toBe(original);
  const branch = "hephaistos/" + owner.threadId;
  git(tree.folder, "branch", "-m", branch);
  expect(await run(Effect.flip(verify({ ...owner, worktree: tree })))).toBeInstanceOf(
    WorktreeError,
  );
  const worktree = { ...tree, branch };
  expect(await run(verify({ ...owner, worktree }))).toEqual(worktree);
  const foreign = "hephaistos/" + randomUUID();
  git(tree.folder, "branch", "-m", foreign);
  expect(
    await run(Effect.flip(verify({ ...owner, worktree: { ...tree, branch: foreign } }))),
  ).toBeInstanceOf(WorktreeError);
});
