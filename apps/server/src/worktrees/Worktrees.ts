import { execFile } from "node:child_process";
import { lstat, mkdir, readFile, realpath, rmdir } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";

import type { Project } from "@hephaistos/contracts";
import { log } from "@hephaistos/contracts/diagnostics";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class WorktreeError extends Schema.TaggedError<WorktreeError>()("WorktreeError", {
  message: Schema.String,
}) {}

interface Owner {
  readonly dataDirectory: string;
  readonly project: Project;
  readonly threadId: string;
}

export interface Worktree {
  readonly folder: string;
  readonly branch: string;
  readonly baseCommit: string;
}

type Existing = Owner & { readonly worktree: Worktree };

const failure = (cause: unknown) =>
  new WorktreeError({ message: cause instanceof Error ? cause.message : String(cause) });

const io = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: failure });
const execute = promisify(execFile);
const git = (cwd: string, ...args: string[]) =>
  io(() =>
    execute("git", args, {
      cwd,
      windowsHide: true,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
    }),
  ).pipe(Effect.map(({ stdout }) => stdout.trimEnd()));

const samePath = (a: string, b: string) => relative(a, b) === "";

const location = Effect.fnUntraced(function* ({ dataDirectory, threadId }: Owner) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(threadId))
    return yield* failure("Invalid thread id.");
  const root = yield* io(() => realpath(dataDirectory));
  return { folder: join(root, "worktrees", threadId), branch: `hephaistos/${threadId}` };
});

const repository = Effect.fnUntraced(function* (project: Project) {
  const repo = yield* io(() => realpath(project.folder));
  const [top, common, baseCommit] = (yield* git(
    repo,
    "rev-parse",
    "--path-format=absolute",
    "--show-toplevel",
    "--git-common-dir",
    "HEAD^{commit}",
  )).split(/\r?\n/);
  if (!top || !common || !baseCommit || !samePath(repo, top))
    return yield* failure("Project is not a repository root.");
  return { repo, common, baseCommit };
});

const directoryId = Effect.fnUntraced(function* (folder: string) {
  const stat = yield* io(() => lstat(folder, { bigint: true }));
  if (!stat.isDirectory() || !samePath(folder, yield* io(() => realpath(folder))))
    return yield* failure(`Unexpected worktree location: ${folder}`);
  return `${stat.dev}:${stat.ino}`;
});

export const verify = Effect.fn("Worktrees.verify")(function* (input: Existing) {
  const { folder, branch } = yield* location(input);
  const { worktree } = input;
  if (worktree.folder !== folder || worktree.branch !== branch)
    return yield* failure("Worktree does not belong to this thread.");
  yield* directoryId(folder);
  const [{ common }, registration] = yield* Effect.all(
    [
      repository(input.project),
      git(
        folder,
        "rev-parse",
        "--path-format=absolute",
        "--show-toplevel",
        "--git-common-dir",
        "--absolute-git-dir",
        "--symbolic-full-name",
        "HEAD",
      ),
    ],
    { concurrency: "unbounded" },
  );
  const [top, shared, admin, ref] = registration.split(/\r?\n/);
  if (
    !admin ||
    !top ||
    !shared ||
    !samePath(dirname(admin), join(common, "worktrees")) ||
    !samePath(top, folder) ||
    !samePath(shared, common)
  )
    return yield* failure("Worktree belongs to another repository.");
  const backlink = yield* io(() => readFile(join(admin, "gitdir"), "utf8"));
  if (
    !samePath(resolve(admin, backlink.trimEnd()), join(folder, ".git")) ||
    ref !== `refs/heads/${branch}`
  )
    return yield* failure("Worktree registration or branch changed.");
  return worktree;
});

const pending = new WeakMap<Worktree, string>();

export const cleanup = Effect.fn("Worktrees.cleanup")(function* (input: Existing) {
  const { folder, branch, baseCommit } = yield* verify(input);
  if (pending.get(input.worktree) !== (yield* directoryId(folder)))
    return yield* failure("Only newly created worktrees can be removed.");
  if (
    (yield* git(folder, "rev-parse", "HEAD")) !== baseCommit ||
    (yield* git(
      folder,
      "status",
      "--porcelain",
      "--ignored",
      "--untracked-files=normal",
      "--ignore-submodules=none",
    )) !== "" ||
    (yield* git(folder, "ls-files", "-v", "-z"))
      .split("\0")
      .some((entry) => entry && !entry.startsWith("H "))
  )
    return yield* failure(`Preserved changed worktree at ${folder}`);
  const repo = input.project.folder;
  yield* git(repo, "worktree", "remove", folder);
  return yield* Effect.asVoid(git(repo, "update-ref", "-d", `refs/heads/${branch}`, baseCommit));
});

export const create = Effect.fn("Worktrees.create")(function* (
  input: Owner & {
    readonly prepare: (folder: string) => Effect.Effect<unknown, Error>;
  },
) {
  const { folder, branch } = yield* location(input);
  const { repo, baseCommit } = yield* repository(input.project);
  const worktree = Object.freeze({ folder, branch, baseCommit });
  yield* io(() => mkdir(dirname(folder), { recursive: true }));
  yield* directoryId(dirname(folder));
  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      yield* io(() => mkdir(folder));
      yield* git(repo, "worktree", "add", "-b", branch, folder, baseCommit).pipe(
        Effect.onError(() => io(() => rmdir(folder)).pipe(Effect.ignore)),
      );
      pending.set(worktree, yield* directoryId(folder));
      const existing = { ...input, worktree };
      return yield* restore(
        Effect.gen(function* () {
          yield* verify(existing);
          yield* input.prepare(folder).pipe(Effect.mapError(failure));
          return yield* verify(existing);
        }),
      ).pipe(
        Effect.onError(() =>
          cleanup(existing).pipe(Effect.catch(() => log("worktree.cleanupFailed"))),
        ),
      );
    }),
  );
});
