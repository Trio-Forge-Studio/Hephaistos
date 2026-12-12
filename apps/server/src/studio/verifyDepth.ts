import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFile, cp, mkdtemp, realpath, rm } from "node:fs/promises";
import { freemem, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { ProjectId, ThreadId } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import { verifyAudits } from "../audits/verify.ts";
import { build } from "../mcp/Build.ts";
import type { ToolResult } from "../mcp/Gateway.ts";
import * as Database from "../persistence/Database.ts";
import { projects, threads } from "../persistence/schema.ts";
import { reviewCommit, reviewEvidence, reviewCapture, reviewFilm } from "../playtest/Evidence.ts";
import * as StudioHost from "../threads/StudioHost.ts";
import * as Threads from "../threads/Threads.ts";
import { makeServices } from "../threads/Runtime.ts";
import { hasOwner } from "./Ownership.ts";

const home = await realpath(await mkdtemp(join(tmpdir(), "hephaistos-depth-")));
const threadId = ThreadId.make(randomUUID());
const projectId = ProjectId.make(randomUUID());
const folder = join(home, "worktrees", threadId);
const workspace = { threadId, projectId, folder };
const media = process.argv.includes("--media");
const freeMiB = () => Math.round(freemem() / 1024 ** 2);
const verify = Effect.gen(function* () {
  const commit = yield* reviewCommit(workspace);
  assert(commit);
  const db = yield* Database.Database;
  const createdAt = new Date().toISOString();
  yield* db.insert(projects).values({ id: projectId, name: "Depth", folder: home, createdAt });
  yield* db.insert(threads).values({
    id: threadId,
    projectId,
    folder,
    branch: "probe",
    baseCommit: commit,
    title: "Depth",
    createdAt,
  });
  const host = yield* StudioHost.make(home, {
    desktop: "hidden",
    pluginSource: resolve("apps/studio-plugin/Companion.lua"),
    canLaunch: yield* Threads.launchGuard,
  });
  const control = yield* Threads.make(
    yield* makeServices(home, host.tools),
    undefined,
    undefined,
    host.release,
  );
  const compiled = yield* build(home, folder);
  assert(!compiled.isError);
  const compiler = yield* host.startCompiler(workspace);
  const session = yield* host.acquire(workspace);
  console.log("Studio ready", session.studio.pid);
  const test = host.tools.find((tool) => tool.name === "playtest");
  assert(test);
  const owner = { id: threadId, projectId, folder };
  if (media) {
    for (const scenario of ["duo", "film", "boot"]) {
      let minimum = freeMiB();
      console.log("Starting", scenario, "with", minimum, "MiB free");
      const sample = setInterval(() => {
        minimum = Math.min(minimum, freeMiB());
      }, 500);
      const result: ToolResult = yield* test
        .run(workspace, { scenario })
        .pipe(Effect.ensuring(Effect.sync(() => clearInterval(sample))));
      const { verdict, round, film, reasons, players, screenshots } = result.structuredContent;
      console.log(scenario, verdict, reasons, film, screenshots, "minimum free MiB", minimum);
      if (verdict !== "PASS") continue;
      assert(typeof round === "string");
      if (scenario === "duo") {
        assert.equal(players, 2);
        assert(film && typeof film === "object" && "player" in film && film.player === 2);
        const second = yield* Effect.promise(() => reviewFilm(home, owner, commit, round));
        assert(second.length > 1000);
        const [a, b]: string[] = yield* Effect.promise((): Promise<string[]> =>
          Promise.all(
            ["p1-counters", "p2-counters"].map((name) =>
              reviewCapture(home, owner, commit, round, name),
            ),
          ),
        );
        assert(a && b && a !== b);
        assert.equal(result.images?.[0]?.data, a);
        assert.equal(result.images?.[1]?.data, b);
      }
      if (scenario === "film") {
        assert(film);
        const file = yield* Effect.promise(() => reviewFilm(home, owner, commit, round));
        assert(file.length > 1000);
      }
    }
  } else {
    yield* Effect.promise(async () => {
      const capabilities = await session
        .run(`
local d = game:GetService("StudioDeviceSimulatorService")
local t = game:GetService("StudioTestService")
local info = {active=d:GetDeviceAsync(), multiplayer=type(t.ExecuteMultiplayerTestAsync) == "function"}
for _, id in d:GetDeviceListAsync() do
  if id ~= "default" then
    local entry = d:GetDeviceInfoAsync(id)
    if not entry.IsCustom and entry.DeviceForm then
      local form = entry.DeviceForm.Name
      info[form] = (info[form] or 0) + 1
    end
  end
end
return info
`)
        .catch((error: Error) => ({ output: error.message }));
      console.log("Studio capabilities", capabilities.output);
      await verifyAudits(session);
    });
    for (const device of ["phone", "tablet", undefined] as const) {
      const result: ToolResult = yield* test.run(workspace, {
        scenario: "boot",
        ...(device ? { device } : {}),
      });
      const { verdict, profile, reasons, round } = result.structuredContent;
      console.log("Boot", device ?? "default", verdict, profile, reasons);
      const current = yield* Effect.promise(() =>
        session.run('return game:GetService("StudioDeviceSimulatorService"):GetDeviceAsync()'),
      );
      assert.equal(current.output, "default");
      assert.equal(verdict, "PASS");
      if (device) assert(profile);
      assert.equal(result.structuredContent.device, device);
      assert(typeof round === "string");
      const image = yield* Effect.promise(() => reviewCapture(home, owner, commit, round, "boot"));
      assert(image && image === result.images?.[0]?.data);
      assert(!session.unresponsive());
    }
    const results = yield* Effect.promise(() => reviewEvidence(home, owner, commit));
    assert.deepEqual(
      new Set(results.map((item) => item.device)),
      new Set(["phone", "tablet", undefined]),
    );
  }
  yield* control.pauseThread({ threadId });
  assert(session.exited());
  assert(!(yield* Effect.promise(compiler.running)));
  assert.match((yield* Effect.flip(host.acquire(workspace))).message, /paused/);
  yield* control.resumeThread({ threadId });
  if (media) {
    const results = yield* Effect.promise(() => reviewEvidence(home, owner, commit));
    for (const take of results.filter((item) => item.film)) {
      assert(take.film);
      const mp4 = join(home, "playtests", take.round, "take.mp4");
      const hashes = execFileSync(
        "ffmpeg",
        ["-v", "error", "-nostdin", "-i", mp4, "-f", "framemd5", "-"],
        { encoding: "utf8", windowsHide: true },
      );
      const frames = hashes
        .split(/\r?\n/)
        .filter((line) => line.startsWith("0,"))
        .map((line) => line.split(",").at(-1));
      if (take.scenario === "film") assert(new Set(frames).size >= 2);
      assert.equal(frames.length, Math.round(take.film.durationMs / 40));
      console.log(
        "Decoded",
        frames.length,
        "frames after Studio closed,",
        new Set(frames).size,
        "different decoded hashes for",
        take.scenario,
      );
    }
    assert.deepEqual(
      results
        .filter((item) => item.verdict === "PASS")
        .map((item) => item.scenario)
        .toSorted(),
      ["boot", "duo", "film"],
    );
  }
  console.log("Pause closed the owned Studio and compiler and blocked relaunch. Resume succeeded.");
});
try {
  await cp("packages/game-template/template", folder, {
    recursive: true,
    filter: (path) =>
      !["node_modules", ".forge", "out", "include", ".git"].includes(basename(path)),
  });
  if (media)
    await appendFile(
      join(folder, "scenarios", "duo.toml"),
      '\n[[step]]\nid = "second-take"\nplayer = 2\nfilm = { seconds = 2 }\n',
    );
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: folder, windowsHide: true, stdio: "pipe" });
  git("init", "--quiet", "-b", "probe");
  git("add", "--all");
  git(
    "-c",
    "user.name=Hephaistos",
    "-c",
    "user.email=hephaistos@localhost",
    "commit",
    "--no-gpg-sign",
    "-m",
    "Create depth fixture",
  );
  await Effect.runPromise(
    verify.pipe(
      Effect.scoped,
      Effect.provide(
        Database.layer({
          filename: ":memory:",
          migrationsFolder: resolve("apps/server/drizzle"),
        }),
      ),
    ),
  );
} finally {
  if (await hasOwner(home)) console.error("Retained Studio ownership record in", home);
  else await rm(home, { recursive: true, force: true, maxRetries: 3 });
}
