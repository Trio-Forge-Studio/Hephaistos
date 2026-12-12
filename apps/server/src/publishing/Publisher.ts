import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { prepare } from "../toolchain/Toolchain.ts";
import { PublishError, upload } from "./OpenCloud.ts";

const failure = (message: string) => new PublishError({ message, uncertain: false });
const io = <A>(message: string, run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: () => failure(message) });

const execute = promisify(execFile);
const withoutGit = (env: NodeJS.ProcessEnv) =>
  Object.fromEntries(Object.entries(env).filter(([key]) => !/^GIT_/i.test(key)));
const git = (cwd: string, args: string[], overrides: NodeJS.ProcessEnv = {}) =>
  io("Cannot read the game repository. Check the commit and review size.", (signal) =>
    execute(
      "git",
      [
        "--no-replace-objects",
        "--no-lazy-fetch",
        "--no-optional-locks",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "core.attributesFile=/dev/null",
        ...args,
      ],
      {
        cwd,
        env: {
          ...withoutGit(process.env),
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_ATTR_NOSYSTEM: "1",
          ...overrides,
        },
        signal,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
      },
    ),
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

const layout = [
  "rev-parse",
  "--path-format=absolute",
  "--git-path",
  "objects",
  "--show-object-format",
];

const repository = Effect.fn("Publisher.repository")(function* (
  objects: string | undefined,
  format: string | undefined,
) {
  if (!objects || (format !== "sha1" && format !== "sha256"))
    return yield* failure("Cannot read the game repository layout.");
  const root = yield* Effect.acquireRelease(
    io("Cannot create the staging build folder.", () =>
      mkdtemp(join(tmpdir(), "hephaistos-publish-")),
    ),
    (path) => Effect.promise(() => rm(path, { recursive: true, force: true, maxRetries: 3 })),
  );
  const metadata = join(root, "repository");
  yield* git(root, ["init", "--bare", "--template=", `--object-format=${format}`, metadata]);
  const run = (cwd: string, args: string[], overrides: NodeJS.ProcessEnv = {}) =>
    git(cwd, args, {
      GIT_DIR: metadata,
      GIT_OBJECT_DIRECTORY: objects,
      GIT_WORK_TREE: cwd,
      ...overrides,
    });
  return { root, run };
});

interface Review {
  readonly folder: string;
  readonly previousCommit?: string | undefined;
  readonly stagedCommit?: string | undefined;
}

const source = Effect.fn("Publisher.source")(function* (folder: string, stagedCommit?: string) {
  if (stagedCommit !== undefined) {
    if (!hash.test(stagedCommit)) return yield* failure("Invalid staged commit.");
    const [objects, format] = (yield* git(folder, layout)).trimEnd().split(/\r?\n/);
    const { run } = yield* repository(objects, format);
    return { run, commit: stagedCommit };
  }
  const [objects, format, prefix, index, commit, extra] = (yield* git(folder, [
    ...layout,
    "--show-prefix",
    "--git-path",
    "index",
    "--verify",
    "HEAD^{commit}",
  ]))
    .trimEnd()
    .split(/\r?\n/);
  if (prefix !== "") return yield* failure("Choose the game repository root.");
  if (!index || !commit || !hash.test(commit) || extra !== undefined)
    return yield* failure("Cannot read the game repository layout.");
  const { run } = yield* repository(objects, format);
  yield* run(folder, ["update-ref", "--no-deref", "HEAD", commit]);
  if (
    yield* run(
      folder,
      ["-c", "core.autocrlf=input", "status", "--porcelain", "--untracked-files=all", ...files],
      {
        GIT_INDEX_FILE: index,
      },
    )
  )
    return yield* failure("Commit all game changes before requesting review.");
  return { run, commit };
});

export const cleanCommit = (folder: string) =>
  source(folder).pipe(
    Effect.map(({ commit }) => commit),
    Effect.scoped,
  );

export const review = Effect.fn("Publisher.review")(function* ({
  folder,
  previousCommit,
  stagedCommit,
}: Review) {
  if (previousCommit !== undefined && !hash.test(previousCommit))
    return yield* failure("Invalid previous publish commit.");
  const { run, commit } = yield* source(folder, stagedCommit);
  const base =
    previousCommit ??
    (yield* run(folder, ["rev-list", "--first-parent", "--max-parents=0", commit])).trim();
  const diff = yield* run(folder, [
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
}, Effect.scoped);

type Approved = {
  readonly dataDirectory: string;
  readonly folder: string;
  readonly commit: string;
  readonly universeId: string;
  readonly placeId: string;
  readonly apiKey: string;
} & (
  | { readonly target: "staging"; readonly requestId: string }
  | { readonly target: "live"; readonly stagedId: string; readonly artifactSha256: string }
);

const build = Effect.fn("Publisher.build")(function* ({
  dataDirectory,
  folder,
  commit,
}: Pick<Approved, "dataDirectory" | "folder" | "commit">) {
  const [objects, format] = (yield* git(folder, layout)).trimEnd().split(/\r?\n/);
  const { root, run: checkout } = yield* repository(objects, format);
  if (/^(120000|160000) /m.test(yield* checkout(folder, ["ls-tree", "-r", commit])))
    return yield* failure("Publishing requires regular files without symlinks or submodules.");
  const cwd = join(root, "game");
  yield* io("Cannot create the staging checkout.", () => mkdir(cwd));
  yield* checkout(cwd, ["restore", "--worktree", `--source=${commit}`, ...files]);
  const { bun, rojo, env } = yield* prepare(dataDirectory, cwd).pipe(
    Effect.mapError(() => failure("Could not prepare the pinned game toolchain.")),
  );
  const run = (binary: string, args: string[]) =>
    io("Staging build failed. Check the approved commit locally.", (signal) =>
      execute(binary, args, {
        cwd,
        env: withoutGit(env),
        signal,
        windowsHide: true,
        timeout: 180_000,
      }),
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

const releaseId = Schema.is(Schema.String.check(Schema.isUUID()));
const artifact = (home: string, id: string) => join(home, "releases", `${id}.rbxl`);
const digest = (body: Buffer) => createHash("sha256").update(body).digest("hex");

export const discard = (home: string, id: string) =>
  releaseId(id)
    ? io("Could not remove the staged build.", () => rm(artifact(home, id), { force: true })).pipe(
        Effect.ignore,
      )
    : Effect.void;

export const publish = Effect.fnUntraced(function* (input: Approved) {
  const { universeId, placeId, apiKey, commit, dataDirectory, target } = input;
  const id = input.target === "live" ? input.stagedId : input.requestId;
  if (
    !releaseId(id) ||
    !validId(universeId) ||
    !validId(placeId) ||
    !hash.test(commit) ||
    !/^[!-~]+$/.test(apiKey)
  )
    return yield* failure(`Invalid ${target} target, commit or API key.`);
  const file = artifact(dataDirectory, id);
  if (input.target === "live") {
    const body = yield* io("Staged build missing. Publish to staging again.", () => readFile(file));
    if (digest(body) !== input.artifactSha256)
      return yield* failure("Staged build changed. Publish to staging again.");
    const version = yield* upload(input, body);
    return { version, artifactSha256: input.artifactSha256 };
  }
  const body = yield* build({ dataDirectory, folder: input.folder, commit });
  const artifactSha256 = digest(body);
  yield* io(
    "Could not save the staged build. Check disk space and request a new review.",
    async () => {
      await mkdir(join(dataDirectory, "releases"), { recursive: true });
      await writeFile(file, body, { flag: "wx", mode: 0o600 });
    },
  );
  const version = yield* upload(input, body).pipe(Effect.onError(() => discard(dataDirectory, id)));
  return { version, artifactSha256 };
});
