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
  rokit: "1.2.0",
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
  rokit: {
    release: `rojo-rbx/rokit/releases/download/v${versions.rokit}/rokit-${versions.rokit}-windows-x86_64.zip`,
    digest: "f9ba1704014ff67d51e8005f605955c7c26d2429a5312a9419dc477fc310e96d",
    member: "rokit.exe",
    expected: `rokit ${versions.rokit}`,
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
  const rokitRoot = join(root, "rokit-home");
  yield* io(() => mkdir(rokitRoot, { recursive: true }));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ROKIT_ROOT: rokitRoot,
    BUN_INSTALL: join(root, "bun"),
    BUN_INSTALL_CACHE_DIR: join(root, "cache"),
  };
  const bun = yield* ensureBinary("bun", root, env);
  const rokit = yield* ensureBinary("rokit", root, env);
  const rojo = join(rokitRoot, "tool-storage", "rojo-rbx", "rojo", versions.rojo, "rojo.exe");
  const probe = run(rojo, ["--version"], root, env);
  const expected = `Rojo ${versions.rojo}`;
  if ((yield* Effect.orElseSucceed(probe, () => "")) !== expected) {
    yield* io(() =>
      writeFile(join(root, "rokit.toml"), `[tools]\nrojo = "rojo-rbx/rojo@${versions.rojo}"\n`),
    );
    yield* run(rokit, ["install", "--no-trust-check", "--force"], root, env);
    yield* verify(yield* probe, expected, "rojo");
  }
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
  for (const [name, command] of packages) {
    yield* io(() => access(join(folder, "node_modules", ".bin", command + ".exe")));
    yield* verify(yield* run(bun, ["x", command, "--version"], folder, env), versions[name], name);
  }
  return tools;
});
