import { execFile } from "node:child_process";
import { lstat, mkdir, readFile, realpath, rmdir } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";

import { worktreeSlug, type Project } from "@hephaistos/contracts";
import { log } from "@hephaistos/contracts/diagnostics";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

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

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const location = Effect.fnUntraced(function* ({ dataDirectory, threadId }: Owner) {
  if (!uuid.test(threadId)) return yield* failure("Invalid thread id.");
  const root = yield* io(() => realpath(dataDirectory));
  return join(root, "worktrees", threadId);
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
  const folder = yield* location(input);
  const { worktree } = input;
  const { branch } = worktree;
  const slug = branch.slice("hephaistos/".length);
  if (
    worktree.folder !== folder ||
    !branch.startsWith("hephaistos/") ||
    (uuid.test(slug)
      ? slug !== input.threadId
      : !/^[\p{L}\p{N}\p{M}]+(?:-[\p{L}\p{N}\p{M}]+)*$/u.test(slug))
  )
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

const branchLocks = new Map<Project["id"], Semaphore.Semaphore>();
function branchLock(project: Project) {
  let lock = branchLocks.get(project.id);
  if (!lock) {
    lock = Semaphore.makeUnsafe(1);
    branchLocks.set(project.id, lock);
  }
  return lock.withPermits(1);
}

const nameBranch = Effect.fnUntraced(function* (
  repo: string,
  title: string,
  claim: (branch: string) => Effect.Effect<unknown, WorktreeError>,
) {
  const stem = "hephaistos/" + worktreeSlug(title);
  for (let number = 1; ; number++) {
    const branch = number === 1 ? stem : stem + "-" + number;
    const result = yield* Effect.result(claim(branch));
    if (Result.isSuccess(result)) return branch;
    const taken = yield* git(
      repo,
      "for-each-ref",
      "--ignore-case",
      "--count=1",
      "refs/heads/" + branch,
    );
    if (!taken) return yield* result.failure;
  }
});

export const rename = Effect.fn("Worktrees.rename")(
  function* (input: Existing, title: string, save: (branch: string) => Effect.Effect<void, Error>) {
    const { folder, branch } = yield* verify(input);
    const next = yield* nameBranch(folder, title, (name) =>
      name === branch ? Effect.void : git(folder, "branch", "-m", branch, name),
    );
    if (next === branch) return yield* save(branch);
    return yield* save(next).pipe(
      Effect.onError(() =>
        git(folder, "branch", "-m", next, branch).pipe(
          Effect.catch(() => log("worktree.renameRollbackFailed")),
        ),
      ),
    );
  },
  Effect.uninterruptible,
  (action, input) => branchLock(input.project)(action),
);

export const create = Effect.fn("Worktrees.create")(function* (
  input: Owner & {
    readonly title: string;
    readonly prepare: (folder: string) => Effect.Effect<unknown, Error>;
  },
) {
  const folder = yield* location(input);
  const { repo, baseCommit } = yield* repository(input.project);
  yield* io(() => mkdir(dirname(folder), { recursive: true }));
  yield* directoryId(dirname(folder));
  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      yield* io(() => mkdir(folder));
      const removeFolder = io(() => rmdir(folder));
      const branch = yield* nameBranch(repo, input.title, (name) =>
        git(repo, "branch", "--no-track", name, baseCommit),
      ).pipe(
        branchLock(input.project),
        Effect.onError(() => removeFolder.pipe(Effect.ignore)),
      );
      yield* git(repo, "worktree", "add", folder, branch).pipe(
        Effect.onError(() =>
          removeFolder.pipe(
            Effect.andThen(git(repo, "update-ref", "-d", "refs/heads/" + branch, baseCommit)),
            Effect.ignore,
          ),
        ),
      );
      const worktree = Object.freeze({ folder, branch, baseCommit });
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
