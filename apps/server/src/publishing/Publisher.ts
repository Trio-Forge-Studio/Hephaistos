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
  uncertain: Schema.Boolean,
}) {}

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
}

export const review = Effect.fn("Publisher.review")(function* ({ folder, previousCommit }: Review) {
  if (previousCommit !== undefined && !hash.test(previousCommit))
    return yield* failure("Invalid previous publish commit.");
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
    return yield* failure("Commit all game changes before requesting publication.");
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
const versionResponse = Schema.Struct({ versionNumber: Schema.Int });

export const publish = Effect.fnUntraced(function* (input: Approved) {
  const { universeId, placeId, apiKey, commit } = input;
  if (!validId(universeId) || !validId(placeId) || !hash.test(commit) || !/^[!-~]+$/.test(apiKey))
    return yield* failure("Invalid staging target, commit or API key.");
  const body = yield* build({ folder: input.folder, dataDirectory: input.dataDirectory, commit });
  const url = `https://apis.roblox.com/universes/v1/${universeId}/places/${placeId}/versions?versionType=Published`;
  const uncertain = new PublishError({
    message: "Could not confirm publication. Check staging version history before retrying.",
    uncertain: true,
  });
  const response = yield* Effect.tryPromise({
    try: (signal) =>
      fetch(url, {
        method: "POST",
        redirect: "error",
        headers: { "x-api-key": apiKey, "Content-Type": "application/octet-stream" },
        body,
        signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
      }),
    catch: () => uncertain,
  });
  if (!response.ok) {
    const message = `Staging upload returned HTTP ${response.status}.`;
    if (response.status >= 400 && response.status < 500) return yield* failure(message);
    return yield* new PublishError({ message: `${message} ${uncertain.message}`, uncertain: true });
  }
  const result: unknown = yield* Effect.tryPromise({
    try: () => response.json(),
    catch: () => uncertain,
  });
  if (!Schema.is(versionResponse)(result) || result.versionNumber < 1) return yield* uncertain;
  return { version: result.versionNumber };
});
