import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import { delimiter, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

export const versions = {
  bun: "1.4.5",
  rojo: "7.7.1",
  "rbx-forge": "2.4.1",
  "roblox-ts": "3.0.0",
} as const;

export class ToolchainError extends Schema.TaggedError<ToolchainError>()("ToolchainError", {
  message: Schema.String,
}) {}

const failure = (cause: unknown) =>
  new ToolchainError({ message: cause instanceof Error ? cause.message : String(cause) });

const io = <A>(run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: failure });

const execute = promisify(execFile);
const run = (file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) =>
  io((signal) =>
    execute(file, args, { cwd, env, signal, windowsHide: true, timeout: 180_000 }),
  ).pipe(Effect.map(({ stdout }) => stdout.trim()));

const verify = (actual: string, expected: string, name: string) =>
  actual === expected
    ? Effect.void
    : Effect.fail(
        new ToolchainError({
          message: `${name} expected ${expected}, received ${actual}`,
        }),
      );
const bootstrap = {
  bun: {
    release: `oven-sh/bun/releases/download/bun-v${versions.bun}/bun-windows-x64.zip`,
    digest: "815ab45ec7f549abf87e6869584b506eab088e24225683957b7e150b47d6de30",
    member: "bun-windows-x64/bun.exe",
    expected: versions.bun,
  },
  rojo: {
    release: `rojo-rbx/rojo/releases/download/v${versions.rojo}/rojo-${versions.rojo}-windows-x86_64.zip`,
    digest: "d4dfa3493a1613a43fc87312d6dac660d7c8bf38e6a99aa5dcd0d26154ba0b82",
    member: "rojo.exe",
    expected: `Rojo ${versions.rojo}`,
  },
};

const ensureBinary = Effect.fn("Toolchain.ensureBinary")(function* (
  name: keyof typeof bootstrap,
  root: string,
  env: NodeJS.ProcessEnv,
) {
  const { release, digest, member, expected } = bootstrap[name];
  const directory = join(root, name, versions[name]);
  const binary = join(directory, member);
  const probe = run(binary, ["--version"], root, env);
  if ((yield* Effect.orElseSucceed(probe, () => "")) !== expected) {
    const response = yield* io((signal) =>
      fetch(`https://github.com/${release}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
      }),
    );
    if (!response.ok)
      return yield* new ToolchainError({
        message: `Downloading ${name} failed (HTTP ${response.status})`,
      });
    const bytes = yield* io(() => response.bytes());
    yield* verify(
      createHash("sha256").update(bytes).digest("hex"),
      digest,
      `${name} archive SHA-256`,
    );
    yield* io(() => mkdir(directory, { recursive: true }));
    const archive = join(directory, "release.zip");
    yield* io(() => writeFile(archive, bytes));
    yield* run(
      join(env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"),
      ["-xf", archive, member],
      directory,
      env,
    );
    yield* io(() => unlink(archive));
    yield* verify(yield* probe, expected, name);
  }
  return binary;
});

const installation = Semaphore.makeUnsafe(1);

export const provision = Effect.fn("Toolchain.provision")(function* (dataDirectory: string) {
  if (process.platform !== "win32" || process.arch !== "x64")
    return yield* new ToolchainError({ message: "The toolchain requires Windows x64." });
  const root = resolve(dataDirectory, "toolchain");
  yield* io(() => mkdir(root, { recursive: true }));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    BUN_INSTALL: join(root, "bun"),
    BUN_INSTALL_CACHE_DIR: join(root, "cache"),
  };
  const [bun, rojo] = yield* Effect.all(
    [ensureBinary("bun", root, env), ensureBinary("rojo", root, env)],
    { concurrency: "unbounded" },
  );
  const path = process.env.PATH;
  for (const key of Object.keys(env)) if (key.toUpperCase() === "PATH") delete env[key];
  env.PATH = [dirname(bun), dirname(rojo), path].filter(Boolean).join(delimiter);
  return { bun, rojo, env };
}, installation.withPermits(1));

const dependencies = Schema.Record(Schema.String, Schema.String);
const manifest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      dependencies: Schema.optionalKey(dependencies),
      devDependencies: Schema.optionalKey(dependencies),
    }),
  ),
);

const packages = [
  ["rbx-forge", "forge"],
  ["roblox-ts", "rbxtsc"],
] as const;

export const prepare = Effect.fn("Toolchain.prepare")(function* (
  dataDirectory: string,
  folder: string,
) {
  const source = yield* io(() => readFile(join(folder, "package.json"), "utf8"));
  const project = yield* manifest(source).pipe(Effect.mapError(failure));
  for (const [name] of packages) {
    yield* verify(
      project.devDependencies?.[name] ?? project.dependencies?.[name] ?? "missing",
      versions[name],
      name,
    );
  }
  yield* io(() => access(join(folder, "bun.lock")));
  const tools = yield* provision(dataDirectory);
  const { bun, env } = tools;
  yield* run(bun, ["install", "--frozen-lockfile", "--ignore-scripts"], folder, env);
  yield* Effect.forEach(
    packages,
    Effect.fnUntraced(function* ([name, command]) {
      yield* io(() => access(join(folder, "node_modules", ".bin", command + ".exe")));
      yield* verify(
        yield* run(bun, ["x", command, "--version"], folder, env),
        versions[name],
        name,
      );
    }),
    { concurrency: "unbounded", discard: true },
  );
  return tools;
});
