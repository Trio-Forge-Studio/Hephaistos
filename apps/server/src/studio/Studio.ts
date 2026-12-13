import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { captureClient } from "./ClientWindows.ts";
import {
  companionVersion,
  listenCompanion,
  readLaunch,
  StudioError,
  type StudioQuery,
} from "./Companion.ts";
import {
  records,
  readOwner,
  prepareOwner,
  forgetOwner,
  readOptional,
  type Owner,
} from "./Ownership.ts";
import { installPlugin, pluginFolder, opensPanel } from "./Plugin.ts";

export interface StudioOptions {
  readonly dataDirectory: string;
  readonly threadId: string;
  readonly worktree: string;
  readonly env: NodeJS.ProcessEnv;
  readonly pluginSource: string;
  readonly desktop?: "user" | "hidden";
}

const execute = promisify(execFile);
const session = Schema.Struct({ sessionId: Schema.String.check(Schema.isUUID()) });
const started = Schema.is(Schema.Struct({ ...session.fields, started: Schema.Literal(true) }));
export const OpenSession = Schema.Struct({
  ...session.fields,
  services: Schema.Struct({
    studio: Schema.Struct({
      origin: Schema.Literal("forge"),
      status: Schema.Literal("open"),
      place: Schema.String,
      pid: Schema.Int.check(Schema.isGreaterThan(0)),
    }),
    rojo: Schema.Struct({ status: Schema.Literal("ready"), port: Schema.Finite }),
  }),
});
const opened = Schema.is(OpenSession);
const successful = Schema.is(Schema.Struct({ ok: Schema.Literal(true), data: Schema.Unknown }));
const failure = Schema.is(
  Schema.Struct({ ok: Schema.Literal(false), error: Schema.Struct({ code: Schema.String }) }),
);

function wrap(error: unknown) {
  return error instanceof StudioError
    ? error
    : new StudioError({
        message: error instanceof Error ? error.message : "Studio operation failed",
      });
}

async function checkPlugins(folder: string, required = false) {
  await Promise.all(
    Object.entries({
      "ForgePlugin.rbxm": "eac4db263e5ffcd6c3730b68520d31f5247f6fd84afefb765593b9d1b8df9412",
      "RojoManagedPlugin.rbxm": "8b7d6027045d91007354d64f03a57693f00e2d375c8f78b5a51da8701a5db0cb",
    }).map(async ([file, hash]) => {
      const bytes = await readFile(join(folder, file)).catch((error: NodeJS.ErrnoException) => {
        if (required || error.code !== "ENOENT") throw error;
      });
      if (bytes && createHash("sha256").update(bytes).digest("hex") !== hash)
        throw new StudioError({ message: "Refusing to overwrite unfamiliar " + file });
    }),
  );
}

function commands(worktree: string, env: NodeJS.ProcessEnv) {
  const run = (file: string, args: string[]) =>
    execute(file, args, { cwd: worktree, env, windowsHide: true, timeout: 330000 });
  const forge = async (...args: string[]) => {
    const { stdout } = await run("bun", ["x", "forge", ...args, "--json"]).catch(
      (error: unknown) => {
        if (
          error instanceof Error &&
          "stdout" in error &&
          typeof error.stdout === "string" &&
          error.stdout
        )
          return { stdout: error.stdout };
        throw error;
      },
    );
    const result: unknown = JSON.parse(stdout.trim().split("\n").at(-1) ?? "");
    if (successful(result)) return result.data;
    if (failure(result) && args[0] === "status" && result.error.code === "not_running")
      return undefined;
    throw new StudioError({
      message:
        "Forge " +
        args[0] +
        " failed: " +
        (failure(result) ? result.error.code : "unknown response"),
    });
  };
  return { run, forge };
}

async function removeLegacyPlugin(plugins: string, owner: Owner) {
  if (!owner.pluginId) return;
  const plugin = join(plugins, `Hephaistos-${owner.sessionId}.lua`);
  if ((await readOptional(plugin))?.toString().startsWith("-- Hephaistos " + owner.pluginId + "\n"))
    await rm(plugin, { force: true });
  if (owner.icon) {
    const path = join(
      plugins,
      "..",
      "Versions",
      owner.icon.version,
      "content",
      `Hephaistos-${owner.pluginId}.png`,
    );
    const bytes = await readOptional(path);
    if (bytes && createHash("sha256").update(bytes).digest("hex") === owner.icon.hash)
      await rm(path, { force: true });
  }
}

async function stop(forge: ReturnType<typeof commands>["forge"], sessionId: string) {
  const current = await forge("status");
  if (current === undefined) return;
  if (!Schema.is(session)(current) || current.sessionId !== sessionId)
    throw new StudioError({ message: "Forge session changed. Refusing teardown." });
  const down = await forge("down");
  if (
    !Schema.is(Schema.Struct({ ...session.fields, status: Schema.Literal("stopped") }))(down) ||
    down.sessionId !== sessionId
  )
    throw new StudioError({ message: "Forge did not stop the session" });
}

async function release(
  home: string,
  plugins: string,
  owner: Owner,
  forge: ReturnType<typeof commands>["forge"],
  legacy = false,
) {
  try {
    await stop(forge, owner.sessionId);
  } finally {
    await removeLegacyPlugin(plugins, owner);
  }
  await forgetOwner(home, owner, legacy);
}

export async function recoverStudio(
  home: string,
  env: NodeJS.ProcessEnv,
  active: ReadonlySet<string> = new Set(),
) {
  const results = await Promise.allSettled(
    (await records(home)).map(async (file) => {
      const owner = await readOwner(home, file);
      if (!owner || active.has(owner.threadId)) return;
      const { run, forge } = commands(owner.worktree, env);
      if ((await run("bun", ["x", "forge", "--version"])).stdout.trim() !== "2.4.1")
        throw new StudioError({ message: "Expected Forge 2.4.1" });
      await release(home, pluginFolder(env), owner, forge, file === "studio-owner.json");
    }),
  );
  const failed = results.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
}

const compiling = Schema.is(
  Schema.Struct({
    ...session.fields,
    services: Schema.Struct({ compiler: Schema.Struct({ status: Schema.Literal("ready") }) }),
  }),
);
const built = Schema.is(
  Schema.Struct({
    ...session.fields,
    services: Schema.Struct({
      compiler: Schema.Struct({
        status: Schema.Literal("ready"),
        building: Schema.Literal(false),
        lastBuild: Schema.Struct({ startedAt: Schema.NonEmptyString, errors: Schema.Literal(0) }),
      }),
    }),
  }),
);

async function beginForge(options: StudioOptions, compiler: boolean) {
  const { dataDirectory, worktree, env, threadId } = options;
  const record = await prepareOwner(dataDirectory, threadId, worktree);
  const { run, forge } = commands(worktree, env);
  if (
    (await run("bun", ["x", "forge", "--version"])).stdout.trim() !== "2.4.1" ||
    (await run("rojo", ["--version"])).stdout.trim() !== "Rojo 7.7.1"
  )
    throw new StudioError({ message: "Expected Forge 2.4.1 and Rojo 7.7.1" });
  const plugins = pluginFolder(env);
  await checkPlugins(plugins);
  await installPlugin(options.pluginSource, env);
  if (await forge("status"))
    throw new StudioError({ message: "Worktree already has a Forge session" });
  const owner = compiler ? await forge("up") : await forge("up", "--no-compiler");
  if (!started(owner)) throw new StudioError({ message: "Worktree already has a Forge session" });
  const { sessionId } = owner;
  const signed = await record(sessionId).catch(async (error: unknown) => {
    await stop(forge, sessionId);
    throw error;
  });
  return {
    threadId,
    sessionId,
    worktree,
    running: async () => {
      const current = await forge("status");
      return compiling(current) && current.sessionId === sessionId;
    },
    close: () => release(dataDirectory, plugins, signed, forge),
  };
}

export const startCompiler = (options: StudioOptions) => beginForge(options, true);

export async function createStudio(
  options: StudioOptions,
  compiler?: Awaited<ReturnType<typeof startCompiler>>,
) {
  const { dataDirectory, worktree, env, threadId } = options;
  const { forge } = commands(worktree, env);
  const plugins = pluginFolder(env);
  if (compiler) {
    const owner = await readOwner(dataDirectory, "studio-owner-" + threadId + ".json");
    if (
      compiler.worktree !== worktree ||
      compiler.threadId !== threadId ||
      owner?.sessionId !== compiler.sessionId ||
      !(await compiler.running())
    )
      throw new StudioError({ message: "The thread's compiler session changed." });
  }
  const sessionHandle = compiler ?? (await beginForge(options, false));
  const { sessionId } = sessionHandle;
  let studioPid: number | undefined;
  let companion: Awaited<ReturnType<typeof listenCompanion>> | undefined;
  let closing: Promise<void> | undefined;
  const close = () => {
    if (closing) return closing;
    companion?.close();
    companion = undefined;
    closing = (compiler ? closeStudioOnly() : sessionHandle.close()).catch((error: unknown) => {
      closing = undefined;
      throw error;
    });
    return closing;
  };
  async function closeStudioOnly() {
    const current = await forge("status");
    if (!Schema.is(session)(current) || current.sessionId !== sessionId)
      throw new StudioError({ message: "Forge session changed. Refusing teardown." });
    if (!opened(current)) return;
    if (studioPid !== undefined && current.services.studio.pid !== studioPid)
      throw new StudioError({ message: "Studio changed. Refusing teardown." });
    await forge("stop");
  }
  try {
    const up = await forge("up", "--studio", "--desktop", options.desktop ?? "user");
    if (!opened(up) || up.sessionId !== sessionId)
      throw new StudioError({ message: "Missing managed Studio or Rojo" });
    const { studio, rojo } = up.services;
    studioPid = studio.pid;
    const marker = join(worktree, ".forge", "sessions", sessionId, "studio-marker.lua");
    const bridge = await listenCompanion(readLaunch(await readFile(marker, "utf8"), rojo.port), {
      isDev: Boolean(env["HEPHAISTOS_DEV_SERVER_URL"]),
      openPanel: await opensPanel(dataDirectory),
    });
    companion = bridge;
    const rojoSessionId = await bridge.wait();
    await checkPlugins(plugins, true);
    return {
      threadId,
      sessionId,
      studio,
      rojo,
      rojoSessionId,
      companionVersion,
      unresponsive: bridge.unresponsive,
      buildStamp: async () => {
        const status = await forge("status", "--wait");
        if (!built(status) || status.sessionId !== sessionId)
          throw new StudioError({
            message: "Expected a finished, error-free build in the owned Forge session.",
          });
        return status.services.compiler.lastBuild.startedAt;
      },
      exited() {
        try {
          process.kill(studio.pid, 0);
          return false;
        } catch (error) {
          return error instanceof Error && "code" in error && error.code === "ESRCH";
        }
      },
      captureClient: (request: Parameters<typeof captureClient>[1]) =>
        captureClient(studio.pid, request),
      capturePart: bridge.capturePart,
      fingerprint: bridge.fingerprint,
      play: bridge.play,
      playResult: bridge.playResult,
      confirmPart: bridge.confirmPart,
      run: bridge.run,
      logs: bridge.logs,
      screenshot: bridge.screenshot,
      query: (request: StudioQuery) => bridge.query(request),
      close,
    };
  } catch (error) {
    await close();
    throw wrap(error);
  }
}

export const scopedStudio = (options: StudioOptions) =>
  Effect.acquireRelease(
    Effect.tryPromise({ try: () => createStudio(options), catch: wrap }),
    (studio) => Effect.promise(studio.close),
  ).pipe(
    Effect.map(
      ({
        query,
        run,
        logs,
        screenshot,
        captureClient: _captureClient,
        capturePart: _capturePart,
        buildStamp: _buildStamp,
        fingerprint: _fingerprint,
        play: _play,
        playResult: _playResult,
        confirmPart: _confirmPart,
        close: _close,
        ...metadata
      }) =>
        Object.assign({}, metadata, {
          run: (code: string) => Effect.tryPromise({ try: () => run(code), catch: wrap }),
          logs: (limit?: number) => Effect.tryPromise({ try: () => logs(limit), catch: wrap }),
          screenshot: () => Effect.tryPromise({ try: screenshot, catch: wrap }),
          query: (request: StudioQuery) =>
            Effect.tryPromise({ try: () => query(request), catch: wrap }),
        }),
    ),
  );
