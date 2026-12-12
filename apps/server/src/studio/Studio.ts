import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { companionVersion, listenCompanion, StudioError, type StudioQuery } from "./Companion.ts";
import {
  records,
  readOwner,
  prepareOwner,
  forgetOwner,
  readOptional,
  type Owner,
} from "./Ownership.ts";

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
const opened = Schema.is(
  Schema.Struct({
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
  }),
);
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

function pluginFolder(env: NodeJS.ProcessEnv) {
  if (!env.USERPROFILE) throw new StudioError({ message: "Missing Windows user profile" });
  return join(env.USERPROFILE, "AppData", "Local", "Roblox", "Plugins");
}

const pluginPath = (plugins: string, sessionId: string) =>
  join(plugins, `Hephaistos-${sessionId}.lua`);
const header = (owner: Owner) => "-- Hephaistos " + owner.pluginId + "\n";

function iconPath(plugins: string, version: string, pluginId: string) {
  return join(plugins, "..", "Versions", version, "content", `Hephaistos-${pluginId}.png`);
}

async function toolbarIcon(plugins: string, options: StudioOptions) {
  const { env, pluginSource } = options;
  if (!env.SystemRoot) return undefined;
  const { stdout } = await execute(
    join(env.SystemRoot, "System32", "reg.exe"),
    ["query", String.raw`HKCU\Software\Classes\roblox-studio\shell\open\command`, "/ve"],
    { windowsHide: true },
  );
  const executable = stdout.match(/"([^"]+\\RobloxStudioBeta\.exe)"/i)?.[1];
  if (!executable) return undefined;
  const version = basename(dirname(executable));
  if (
    !/^version-[a-f0-9]+$/i.test(version) ||
    dirname(dirname(executable)).toLowerCase() !== join(plugins, "..", "Versions").toLowerCase()
  )
    return undefined;
  const name = env["HEPHAISTOS_DEV_SERVER_URL"] ? "icon-dev.ico" : "icon.ico";
  const ico = await readFile(join(dirname(pluginSource), "../desktop/resources", name));
  const count = ico.readUInt16LE(4);
  for (let i = 0; i < count; i++) {
    const entry = 6 + i * 16;
    if (ico[entry] !== 32 || ico[entry + 1] !== 32) continue;
    const start = ico.readUInt32LE(entry + 12);
    const png = ico.subarray(start, start + ico.readUInt32LE(entry + 8));
    if (png.readUInt32BE(0) !== 0x89504e47) return undefined;
    return { png, owner: { version, hash: createHash("sha256").update(png).digest("hex") } };
  }
  return undefined;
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
  const plugin = pluginPath(plugins, owner.sessionId);
  try {
    await stop(forge, owner.sessionId);
  } finally {
    if ((await readOptional(plugin))?.toString().startsWith(header(owner)))
      await rm(plugin, { force: true });
    if (owner.icon) {
      const path = iconPath(plugins, owner.icon.version, owner.pluginId);
      const bytes = await readOptional(path);
      if (bytes && createHash("sha256").update(bytes).digest("hex") === owner.icon.hash)
        await rm(path, { force: true });
    }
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

export async function createStudio(options: StudioOptions) {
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
  const source = await readFile(options.pluginSource, "utf8");
  if (await forge("status"))
    throw new StudioError({ message: "Worktree already has a Forge session" });
  const owner = await forge("up", "--no-compiler");
  if (!started(owner)) throw new StudioError({ message: "Worktree already has a Forge session" });
  const { sessionId } = owner;
  let ownerRecord: Owner | undefined;
  let companion: Awaited<ReturnType<typeof listenCompanion>> | undefined;
  let closing: Promise<void> | undefined;
  const close = () => {
    if (closing) return closing;
    companion?.close();
    return (closing = ownerRecord
      ? release(dataDirectory, plugins, ownerRecord, forge)
      : stop(forge, sessionId));
  };
  try {
    const icon = await toolbarIcon(plugins, options).catch(() => undefined);
    ownerRecord = await record(sessionId, icon?.owner);
    let iconUri = "";
    if (icon) {
      const path = iconPath(plugins, icon.owner.version, ownerRecord.pluginId);
      iconUri = await writeFile(path, icon.png, { flag: "wx" }).then(
        () => "rbxasset://" + basename(path),
        () => "",
      );
    }
    const marker = join(worktree, ".forge", "sessions", sessionId, "studio-marker.lua");
    const bridge = await listenCompanion((id) => {
      try {
        return (
          /^[\w-]+$/u.test(id) &&
          readFileSync(marker, "utf8").includes(`m:SetAttribute("SessionId","${id}");`)
        );
      } catch {
        return false;
      }
    });
    companion = bridge;
    await mkdir(plugins, { recursive: true });
    const isDev = Boolean(env["HEPHAISTOS_DEV_SERVER_URL"]);
    await writeFile(
      pluginPath(plugins, sessionId),
      header(ownerRecord) +
        `local endpoint = "${bridge.endpoint}"\nlocal secret = "${bridge.secret}"\nlocal isDev = ${isDev}\nlocal iconUri = "${iconUri}"\n${source}`,
      { flag: "wx" },
    );
    const up = await forge("up", "--studio", "--desktop", options.desktop ?? "user");
    if (!opened(up) || up.sessionId !== sessionId)
      throw new StudioError({ message: "Missing managed Studio or Rojo" });
    const { studio, rojo } = up.services;
    const rojoSessionId = await bridge.wait();
    if (!readFileSync(marker, "utf8").includes(`m:SetAttribute("Port","${rojo.port}");`))
      throw new StudioError({ message: "Rojo port mismatch" });
    await checkPlugins(plugins, true);
    return {
      threadId,
      sessionId,
      studio,
      rojo,
      rojoSessionId,
      companionVersion,
      exited() {
        try {
          process.kill(studio.pid, 0);
          return false;
        } catch (error) {
          return error instanceof Error && "code" in error && error.code === "ESRCH";
        }
      },
      capturePart: bridge.capturePart,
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
        capturePart: _capturePart,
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
