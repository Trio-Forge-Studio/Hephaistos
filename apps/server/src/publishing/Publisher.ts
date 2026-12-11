import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { prepare } from "../toolchain/Toolchain.ts";

export class PublishError extends Schema.TaggedError<PublishError>()("PublishError", {
  message: Schema.String,
}) {}

const failure = (message: string) => new PublishError({ message });
const io = <A>(message: string, run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: () => failure(message) });

const execute = promisify(execFile);
const git = (cwd: string, args: string[], env = process.env) =>
  io("Cannot read the game repository. Check the commit and review size.", (signal) =>
    execute("git", ["--no-replace-objects", ...args], {
      cwd,
      env,
      signal,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    }),
  ).pipe(Effect.map(({ stdout }) => stdout));

const files = [
  "--",
  ".",
  ...[
    ".forge",
    ".hephaistos",
    ".env",
    ".env.*",
    ".npmrc",
    ".private",
    "*.pem",
    "*.key",
    "pairing.*",
    ".pairing",
    ".secrets",
    "credentials.json",
    "studio-marker.lua",
    "node_modules",
    "out",
    "include",
    "*.rbxl",
    "*.rbxlx",
  ].flatMap((name) => [`:(exclude,icase,glob)**/${name}`, `:(exclude,icase,glob)**/${name}/**`]),
];
const hash = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

interface Review {
  readonly folder: string;
  readonly previousCommit?: string | undefined;
}

export const review = Effect.fn("Publisher.review")(function* ({ folder, previousCommit }: Review) {
  if (previousCommit !== undefined && !hash.test(previousCommit))
    return yield* failure("Invalid previous publish commit.");
  if ((yield* git(folder, ["rev-parse", "--show-prefix"])).trim())
    return yield* failure("Choose the game repository root.");
  const commit = (yield* git(folder, ["rev-parse", "--verify", "HEAD^{commit}"])).trim();
  if (yield* git(folder, ["status", "--porcelain", "--untracked-files=all", ...files]))
    return yield* failure("Commit all game changes before requesting publication.");
  const base =
    previousCommit ??
    (yield* git(folder, ["rev-list", "--first-parent", "--max-parents=0", commit])).trim();
  const diff = yield* git(folder, [
    "diff",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--no-renames",
    base,
    commit,
    ...files,
  ]);
  return { commit, diff };
});

interface Approved {
  readonly dataDirectory: string;
  readonly folder: string;
  readonly commit: string;
  readonly universeId: string;
  readonly placeId: string;
  readonly apiKey: string;
}

const build = Effect.fn("Publisher.build")(function* ({
  dataDirectory,
  folder,
  commit,
}: Pick<Approved, "dataDirectory" | "folder" | "commit">) {
  const repository = (yield* git(folder, ["rev-parse", "--absolute-git-dir"])).trim();
  if (/^(120000|160000) /m.test(yield* git(folder, ["ls-tree", "-r", commit])))
    return yield* failure("Publishing requires regular files without symlinks or submodules.");
  const root = yield* Effect.acquireRelease(
    io("Cannot create the staging build folder.", () =>
      mkdtemp(join(tmpdir(), "hephaistos-publish-")),
    ),
    (path) => Effect.promise(() => rm(path, { recursive: true, force: true, maxRetries: 3 })),
  );
  const cwd = join(root, "game");
  yield* io("Cannot create the staging checkout.", () => mkdir(cwd));
  yield* git(cwd, ["restore", "--worktree", `--source=${commit}`, ...files], {
    ...process.env,
    GIT_DIR: repository,
    GIT_WORK_TREE: cwd,
    GIT_INDEX_FILE: join(root, "index"),
  });
  const { bun, rojo, env } = yield* prepare(dataDirectory, cwd).pipe(
    Effect.mapError(() => failure("Could not prepare the pinned game toolchain.")),
  );
  const run = (binary: string, args: string[]) =>
    io("Staging build failed. Check the approved commit locally.", (signal) =>
      execute(binary, args, { cwd, env, signal, windowsHide: true, timeout: 180_000 }),
    );
  yield* run(bun, ["x", "forge", "compile", "--json"]);
  const output = join(root, "game.rbxl");
  yield* run(rojo, ["build", "default.project.json", "-o", output]);
  const bytes = yield* io("Could not read the built place.", () => readFile(output));
  if (!bytes.subarray(0, 8).equals(Buffer.from("<roblox!")))
    return yield* failure("Invalid binary place.");
  return bytes;
}, Effect.scoped);

const validId = (id: string) => /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n;
const versionResponse = Schema.Struct({ versionNumber: Schema.Int });

export const publish = Effect.fnUntraced(function* (input: Approved) {
  const { universeId, placeId, apiKey, commit } = input;
  if (!validId(universeId) || !validId(placeId) || !hash.test(commit) || !/^[!-~]+$/.test(apiKey))
    return yield* failure("Invalid staging target, commit or API key.");
  const body = yield* build({ folder: input.folder, dataDirectory: input.dataDirectory, commit });
  const url = `https://apis.roblox.com/universes/v1/${universeId}/places/${placeId}/versions?versionType=Published`;
  const uncertain = "Could not confirm publication. Check staging version history before retrying.";
  const response = yield* io(uncertain, (signal) =>
    fetch(url, {
      method: "POST",
      redirect: "error",
      headers: { "x-api-key": apiKey, "Content-Type": "application/octet-stream" },
      body,
      signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
    }),
  );
  if (!response.ok)
    return yield* failure(
      `Staging upload returned HTTP ${response.status}. Check staging version history before retrying.`,
    );
  const result: unknown = yield* io(uncertain, () => response.json());
  if (!Schema.is(versionResponse)(result) || result.versionNumber < 1)
    return yield* failure(uncertain);
  return { version: result.versionNumber };
});
