import { execFile } from "node:child_process";
import { isDeepStrictEqual, promisify } from "node:util";

import type { BranchReview, Project, Thread } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";

import { snapshot } from "../playtest/Evidence.ts";
import { problem } from "../threads/Conversation.ts";

const execute = promisify(execFile);
const git = (cwd: string, ...args: string[]) =>
  Effect.tryPromise({
    try: (signal) =>
      execute(
        "git",
        [
          "--no-replace-objects",
          "--no-lazy-fetch",
          "-c",
          "core.fsmonitor=false",
          "-c",
          "core.hooksPath=/dev/null",
          ...args,
        ],
        {
          cwd,
          windowsHide: true,
          signal,
          timeout: 30_000,
          maxBuffer: 8 * 1024 * 1024,
          env: Object.fromEntries(
            Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)),
          ),
        },
      ).then(({ stdout }) => stdout.trimEnd()),
    catch: () => problem("Git could not review this branch. Check the checkout and diff size."),
  });

type Approval = Pick<BranchReview, "threadId" | "commit" | "baseCommit" | "baseBranch">;
const inspect = Effect.fnUntraced(function* (thread: Thread, project: Project) {
  const clean = (folder: string) =>
    git(folder, "status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=none");
  const [baseBranch, baseCommit, branch, commit, local, edits] = yield* Effect.all(
    [
      git(project.folder, "branch", "--show-current"),
      git(project.folder, "rev-parse", "HEAD"),
      git(thread.folder, "branch", "--show-current"),
      git(thread.folder, "rev-parse", "HEAD"),
      clean(project.folder),
      clean(thread.folder),
    ],
    { concurrency: "unbounded" },
  );
  if (!baseBranch) return yield* problem("Check out a branch in the project folder before review.");
  if (thread.branch !== branch || thread.projectId !== project.id || branch === baseBranch)
    return yield* problem("The thread branch changed. Reopen this thread.");
  const ancestor = yield* git(project.folder, "merge-base", baseCommit, commit);
  const reason = edits
    ? "Commit or set aside your thread edits, then review again."
    : local
      ? "The project folder has local changes. Keep them safe before merging."
      : ancestor === commit
        ? "This branch is already included in the project."
        : ancestor !== baseCommit
          ? "The branches diverged. Update the thread from the project, rerun checks and review again."
          : "";
  return {
    threadId: thread.id,
    projectId: project.id,
    branch,
    baseBranch,
    baseCommit,
    commit,
    ancestor,
    reason,
    canMerge: !reason,
  };
});

export const make = Effect.fn("BranchReview.make")(function* (home: string) {
  const gate = yield* Semaphore.make(1);
  const pending = new Map<string, Approval & Pick<BranchReview, "evidence">>();
  const review = Effect.fn("BranchReview.review")(function* (thread: Thread, project: Project) {
    pending.delete(thread.id);
    const { ancestor, ...state } = yield* inspect(thread, project);
    const diff = yield* git(
      thread.folder,
      "diff",
      "--no-color",
      "--no-ext-diff",
      "--no-textconv",
      ancestor,
      state.commit,
      "--",
    );
    const evidence = yield* snapshot(home, thread, state.commit);
    if (state.canMerge) pending.set(thread.id, { ...state, evidence });
    return { ...state, diff, evidence } satisfies BranchReview;
  }, gate.withPermits(1));

  const merge = Effect.fn("BranchReview.merge")(function* (
    thread: Thread,
    project: Project,
    approval: Approval,
  ) {
    const seen = pending.get(thread.id);
    const matches = (entry: Approval) =>
      entry.threadId === approval.threadId &&
      entry.commit === approval.commit &&
      entry.baseCommit === approval.baseCommit &&
      entry.baseBranch === approval.baseBranch;
    const stale = problem("The branch review expired. Review both branches again.");
    if (!seen || !matches(seen)) return yield* stale;
    pending.delete(thread.id);
    if (!isDeepStrictEqual(seen.evidence, yield* snapshot(home, thread, seen.commit)))
      return yield* problem("Playtest results changed. Review the latest evidence before merging.");
    const current = yield* inspect(thread, project);
    if (!matches(current)) return yield* stale;
    if (!current.canMerge) return yield* problem(current.reason);
    return yield* git(
      project.folder,
      "-c",
      "merge.autoStash=false",
      "merge",
      "--ff-only",
      "--no-overwrite-ignore",
      "--no-edit",
      "--no-squash",
      "--no-autostash",
      current.commit,
    ).pipe(
      Effect.mapError(() =>
        problem("Git could not fast-forward the project. Check local files and review again."),
      ),
      Effect.uninterruptible,
      Effect.asVoid,
    );
  }, gate.withPermits(1));
  return { review, merge };
});
