import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve, relative } from "node:path";
import { promisify } from "node:util";
import { ProjectError, type Thread } from "@hephaistos/contracts";
import { connect } from "@hephaistos/contracts/client";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as Layer from "effect/Layer";
import { hasOwner } from "../studio/Ownership.ts";
import * as StudioHost from "../threads/StudioHost.ts";
import { inspectBay } from "./InspectBay.ts";
import * as Server from "../Server.ts";
import { build } from "../mcp/Build.ts";
import { prepare, provision, versions } from "../toolchain/Toolchain.ts";

const root = resolve(import.meta.dirname, "../../../..");
const fixture = join(root, "benchmarks/bramble-bay");
const output = join(root, ".hephaistos/bramble-bay");
const verify = process.argv.includes("--verify");
const studio = process.argv.includes("--studio");
const execute = promisify(execFile);
const io = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) =>
      new ProjectError({ reason: cause instanceof Error ? cause.message : String(cause) }),
  });

async function assemble(template: string) {
  const starter = join(root, "packages/game-template/template");
  const game = join(fixture, "game");
  const skip = new Set([
    "node_modules",
    "out",
    "include",
    ".git",
    ".forge",
    "flamework.build",
    "game.rbxl",
    "game.rbxlx",
  ]);
  const copy = (source: string) =>
    cp(source, template, {
      recursive: true,
      filter: (file) => {
        const name = relative(source, file);
        if (source === starter && (name === "src" || name === "scenarios")) return false;
        return !skip.has(name);
      },
    });
  await copy(starter);
  await copy(game);
  await cp(join(fixture, "rokit.toml"), join(template, "rokit.toml"));
  const guide = join(template, "AGENTS.md");
  const instructions = await readFile(guide, "utf8");
  await writeFile(
    guide,
    instructions.split("## Game rules")[0] +
      "## Bramble Bay\n\nRead GAME.md for the rules, controls and stable test probes. Run bun test ./tests after changing game logic. Keep the benchmark playable offline.\n",
  );
  const hash = createHash("sha256");
  for (const name of readdirSync(template, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile())
    .map((file) => relative(template, join(file.parentPath, file.name)))
    .toSorted()) {
    hash
      .update(name.replaceAll("\\", "/"))
      .update("\0")
      .update(readFileSync(join(template, name)))
      .update("\0");
  }
  return hash.digest("hex");
}

const compile = Effect.fn("Benchmark.compile")(function* (home: string, folder: string) {
  const start = performance.now();
  const result = yield* build(home, folder);
  assert(!result.isError, JSON.stringify(result.structuredContent, null, 2));
  return Math.round(performance.now() - start);
});

const loopbackResult = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      status: Schema.String,
      errors: Schema.Int,
      done: Schema.Boolean,
      runContext: Schema.String,
      frames: Schema.Int,
      output: Schema.Array(Schema.Struct({ message: Schema.String })),
    }),
  ),
);

async function loopback(cwd: string) {
  const { stdout: version } = await execute("ree", ["--version"], {
    cwd,
    windowsHide: true,
    timeout: 10000,
  });
  const ree = version.trim().replace(/^ree /, "");
  const manifest = await readFile(join(cwd, "rokit.toml"), "utf8");
  assert(
    manifest.includes("roblox-engine-emulator@" + ree + '"'),
    "Install the pinned ree with rokit install in benchmarks/bramble-bay.",
  );
  const start = performance.now();
  const { stdout } = await execute(
    "ree",
    [
      "run",
      "--run-context",
      "loopback",
      "--rojo",
      "default.project.json",
      "--client-profile",
      JSON.stringify([41, 93].map((userId) => ({ identity: { userId } }))),
      "--physics",
      "on",
      "--harness",
      "tests/loopback.luau",
      "--seconds",
      "24",
      "--offline",
    ],
    { cwd, timeout: 60000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
  );
  const result = loopbackResult(stdout);
  const lines = result.output.map((line) => line.message);
  const passed = lines.indexOf("BRAMBLE_BAY_LOOPBACK_OK");
  assert(
    result.status === "ok" &&
      result.errors === 0 &&
      result.done &&
      result.runContext === "loopback" &&
      passed >= 0 &&
      lines.indexOf("@done") > passed,
    lines.slice(-12).join("\n"),
  );
  console.log("Offline gameplay passed in", result.frames, "frames.");
  return { ms: Math.round(performance.now() - start), frames: result.frames, ree };
}

function seed(home: string, template: string, artifacts: string) {
  return Effect.gen(function* () {
    const host = yield* StudioHost.make(home, {
      desktop: "hidden",
      pluginSource: resolve(import.meta.dirname, "../../../studio-plugin/Companion.lua"),
    });
    const layer = Server.layer(
      home,
      resolve(import.meta.dirname, "../../drizzle"),
      {
        template,
        prepare: (folder) =>
          prepare(home, folder).pipe(
            Effect.mapError((error) => new ProjectError({ reason: error.message })),
          ),
      },
      { studio: host },
    );
    console.log("Preparing the pinned Bun, Rojo and game dependencies…");
    yield* prepare(output, template);
    yield* io(() => cp(join(output, "toolchain"), join(home, "toolchain"), { recursive: true }));
    const start = performance.now();
    const connection = yield* Server.listen.pipe(Effect.provide(yield* Layer.build(layer)));
    const client = yield* connect(connection);
    const project = yield* client.createProject({ name: "Bramble Bay", parentFolder: home });
    const projectMs = Math.round(performance.now() - start);
    console.log("Created", project.folder);
    const { bun, rojo, env } = yield* provision(home);
    const run = (command: string, args: string[], cwd = project.folder) =>
      io(() => execute(command, args, { cwd, env, windowsHide: true, timeout: 180000 }));
    const baselineMs = yield* compile(home, project.folder);
    const test = yield* run(bun, ["test", "./tests"]);
    assert(/\b[1-9]\d* pass\b/.test(test.stdout + test.stderr), "The game suite ran no tests.");
    console.log((test.stdout + test.stderr).trim());
    const gameplay = verify ? yield* io(() => loopback(project.folder)) : undefined;
    const place = join(artifacts, "Bramble Bay.rbxl");
    yield* run(rojo, ["build", "default.project.json", "-o", place]);
    const binary = yield* io(() => readFile(place));
    assert(binary.byteLength > 0);
    const placeSha256 = createHash("sha256").update(binary).digest("hex");
    const reviewer = {
      name: "Inspect catches",
      provider: "codex",
      mode: "review",
      effort: "high",
      skills: ["game-verification"],
      prompt: "Review the catch radius.",
    } as const;
    const builder = {
      name: "Tune rewards",
      provider: "claude",
      mode: "ask",
      effort: "medium",
      skills: ["game-engineering"],
      prompt: "Check the nest reward.",
    } as const;
    if (verify) {
      for (const preset of [builder, reviewer])
        yield* client.savePreset({ projectId: project.id, preset });
    }
    const threadStart = performance.now();
    const [claude, codex] = yield* Effect.all(
      [
        client.createThread({
          projectId: project.id,
          title: "Nest rewards",
          provider: "claude",
          ...(verify ? { presetName: builder.name } : {}),
        }),
        client.createThread({
          projectId: project.id,
          title: "Feeding and aim",
          provider: "codex",
          ...(verify ? { presetName: reviewer.name } : {}),
        }),
      ],
      { concurrency: "unbounded" },
    );
    const threadsMs = Math.round(performance.now() - threadStart);
    const saved = yield* client.listThreads({ projectId: project.id });
    assert.deepEqual(saved.map((t) => t.provider).toSorted(), ["claude", "codex"]);
    assert.notEqual(claude.folder, codex.folder);
    assert.notEqual(claude.branch, codex.branch);
    assert.equal(claude.baseCommit, codex.baseCommit);
    if (verify) {
      assert.deepEqual(saved.find((t) => t.id === claude.id)?.preset, builder);
      assert.deepEqual(saved.find((t) => t.id === codex.id)?.preset, reviewer);
      const note = yield* client.saveFact({
        projectId: claude.projectId,
        fact: {
          title: "Unlock the nest",
          kind: "decision",
          body: "Catch three berries before collecting the egg.",
        },
      });
      const [facts] = yield* client
        .watchMemory({ projectId: codex.projectId })
        .pipe(Stream.take(1), Stream.runCollect);
      assert.deepEqual(facts, [note]);
      console.log("Both presets and shared project memory verified.");
    }
    const changes = (thread: Thread) => client.threadChanges({ threadId: thread.id });
    for (const thread of [claude, codex]) assert.equal(yield* changes(thread), "");
    const timings: Record<string, number> = { projectMs, baselineMs, threadsMs };
    if (gameplay) timings.loopbackMs = gameplay.ms;
    if (verify) {
      const config = "src/shared/config.ts";
      const original = yield* io(() => readFile(join(project.folder, config), "utf8"));
      const edits = [
        { thread: claude, key: "eggTrust", value: 13 },
        { thread: codex, key: "catchRadius", value: 4.125 },
      ] as const;
      const expected = new Map<Thread, string>();
      for (const { thread, key, value } of edits) {
        const next = original.replace(new RegExp(key + ": [0-9.]+,"), key + ": " + value + ",");
        assert.notEqual(next, original, "Missing baseline for " + key);
        expected.set(thread, next);
        yield* io(() => writeFile(join(thread.folder, config), next));
        timings[thread.provider + "BuildMs"] = yield* compile(home, thread.folder);
        yield* run(bun, ["test", "./tests"], thread.folder);
        const compiled = yield* io(() =>
          readFile(join(thread.folder, "out/shared/config.luau"), "utf8"),
        );
        assert(compiled.includes(key + " = " + value + ","), "Missing compiled edit to " + key);
      }
      for (const { thread, key, value } of edits) {
        const diff = yield* changes(thread);
        const additions = diff
          .split("\n")
          .filter((line) => line.startsWith("+") && !line.startsWith("+++"));
        assert.equal(additions.length, 1);
        assert(additions[0]?.includes(key + ": " + value + ","));
        assert.equal(
          yield* io(() => readFile(join(thread.folder, config), "utf8")),
          expected.get(thread),
        );
      }
      assert.equal(yield* io(() => readFile(join(project.folder, config), "utf8")), original);
      assert.equal((yield* run("git", ["status", "--porcelain"])).stdout, "");
      console.log("Verified independent compiled edits and diffs in both worktrees.");
    }
    let studioMode;
    if (studio) {
      const launched = performance.now();
      studioMode = yield* io(() =>
        inspectBay(client, host, codex, claude, artifacts, {
          confirmLowMemory: process.argv.includes("--confirm-low-memory"),
          sequential: process.argv.includes("--sequential"),
        }),
      );
      timings.studioMs = Math.round(performance.now() - launched);
    }
    return {
      timings,
      studioMode,
      verifiedMapReview: studio,
      loopbackFrames: gameplay?.frames,
      placeBytes: binary.byteLength,
      placeSha256,
      versions: { ...versions, ree: gameplay?.ree },
      worktrees: saved.length,
    };
  }).pipe(Effect.scoped);
}

await mkdir(output, { recursive: true });
const scratch = await mkdtemp(join(output, "run-"));
let home: string;
try {
  const template = join(scratch, "starter");
  const digest = await assemble(template);
  const version = join(output, digest.slice(0, 12));
  await mkdir(version, { recursive: true });
  const prefix = verify ? "verification-" : process.argv.includes("--fresh") ? "trial-" : undefined;
  const artifacts = prefix ? await mkdtemp(join(version, prefix)) : version;
  home = join(verify ? scratch : artifacts, "profile");
  const report = join(artifacts, "report.json");
  if (verify || !existsSync(report)) {
    if (!verify && existsSync(home))
      throw new Error(
        "Unfinished setup at " + home + ". Move that folder aside before trying again.",
      );
    await mkdir(home);
    const result = await Effect.runPromise(seed(home, template, artifacts)).catch(async (error) => {
      if (!verify) await rm(home, { recursive: true, force: true, maxRetries: 5 });
      throw error;
    });
    const record = {
      digest,
      measuredAt: new Date().toISOString(),
      verifiedWorktreeEdits: verify,
      verifiedPresetsAndMemory: verify,
      studio,
      ...result,
    };
    await writeFile(report, JSON.stringify(record, null, 2) + "\n");
    console.log("PASS", record);
  }
  console.log("Place", join(artifacts, "Bramble Bay.rbxl"));
  console.log("Report", report);
} finally {
  if (studio && existsSync(join(scratch, "profile")) && (await hasOwner(join(scratch, "profile"))))
    console.error("Retained Studio recovery data at", scratch);
  else await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
}
if (!verify) {
  console.log("Profile", home);
  if (process.argv.includes("--open")) {
    const desktop = spawn(process.execPath, [join(root, "apps/desktop/scripts/start.ts")], {
      cwd: root,
      env: { ...process.env, HEPHAISTOS_HOME: home },
      stdio: "inherit",
    });
    const [status] = await once(desktop, "exit");
    process.exitCode = status ?? 1;
  }
}
