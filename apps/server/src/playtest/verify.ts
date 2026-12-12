import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cp, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { ProjectId, ThreadId } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { build } from "../mcp/Build.ts";
import * as Gateway from "../mcp/Gateway.ts";
import { hasOwner } from "../studio/Ownership.ts";
import * as StudioHost from "../threads/StudioHost.ts";
import { reviewCapture, reviewCommit, reviewEvidence } from "./Evidence.ts";
import { mismatches } from "./Fingerprint.ts";
import { readScenario } from "./Scenario.ts";

const consoleRead = Schema.Struct({
  marker: Schema.String,
  entries: Schema.Int,
  errors: Schema.Array(Schema.String),
});
const hashes = Schema.NonEmptyArray(
  Schema.Struct({
    path: Schema.NonEmptyArray(Schema.NonEmptyString),
    className: Schema.NonEmptyString,
    sha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  }),
);
const decodeScripts = Schema.decodeUnknownSync(
  Schema.Struct({
    commit: Schema.NullOr(Schema.String),
    scripts: Schema.Struct({ before: hashes, edit: hashes, server: hashes, after: hashes }),
  }),
);
const decodeStale = Schema.decodeUnknownSync(
  Schema.Struct({
    verdict: Schema.Literal("INCONCLUSIVE"),
    reasons: Schema.NonEmptyArray(
      Schema.Struct({ code: Schema.Literal("place-not-current-build"), message: Schema.String }),
    ),
  }),
);
const decode = Schema.decodeUnknownSync(
  Schema.Struct({
    scenario: Schema.String,
    round: Schema.String.check(Schema.isUUID()),
    verdict: Schema.String,
    reasons: Schema.Array(Schema.Struct({ code: Schema.String, message: Schema.String })),
    steps: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        outcome: Schema.String,
        checks: Schema.Array(Schema.Boolean),
        observed: Schema.Array(Schema.Record(Schema.String, Schema.Json)),
      }),
    ),
    arrangements: Schema.Int,
    server: consoleRead,
    client: consoleRead,
    build: Schema.Struct({
      startedAt: Schema.NonEmptyString,
      lastBuildStartedAt: Schema.NonEmptyString,
      scripts: Schema.Int,
      editMatches: Schema.Literal(true),
      serverMatches: Schema.Literal(true),
      unchanged: Schema.Literal(true),
    }),
  }),
);

const home = await realpath(await mkdtemp(join(tmpdir(), "hephaistos-play-")));
const threadId = ThreadId.make(randomUUID());
const folder = join(home, "worktrees", threadId);
const workspace = { threadId, folder, projectId: ProjectId.make(randomUUID()) };
const owner = { id: threadId, folder, projectId: workspace.projectId };
const marker = "IntentionalPlaytestFault";
const faults = {
  "false-expect": 'expect = [{ server = "false" }]',
  "false-wait": 'timeout = 0.3\nwait_for = [{ server = "false" }]',
  "missing-button": 'timeout = 0.5\nclick = "PlayerGui.Counter.Panel.NoSuchButton"',
  "expression-error": `expect = [{ client = 'error("bad expression")' }]`,
};
const jump = `format = 1
summary = "A Space press makes the grounded character jump."

[luau]
client = '''
local player = game:GetService("Players").LocalPlayer
local character = player.Character
local humanoid = character and character:FindFirstChildOfClass("Humanoid")
'''

[[step]]
id = "on-ground"
timeout = 15
wait_for = [{ client = 'humanoid and humanoid.FloorMaterial ~= Enum.Material.Air' }]

[[step]]
id = "observe-jump"
arrange = { client = '''
humanoid.Jumping:Connect(function(active)
    if active then player:SetAttribute("ObservedJump", true) end
end)
''' }

[[step]]
id = "press-space"
press = "Space"
wait_for = [{ client = 'player:GetAttribute("ObservedJump") == true' }]
`;
const prompt = `format = 1
summary = "Move to a prompt and hold it until the server observes the trigger."

[[step]]
id = "add-fixture"
arrange = { server = '''
local part = Instance.new("Part")
part.Name = "PromptProbe"
part.Anchored = true
part.Position = workspace.Spawn.Position + Vector3.new(20, 2, 0)
local prompt = Instance.new("ProximityPrompt")
prompt.Name = "Check"
prompt.RequiresLineOfSight = false
prompt.HoldDuration = 0.3
prompt.Triggered:Connect(function(player)
    player:SetAttribute("PromptTriggered", true)
end)
prompt.Parent = part
part.Parent = workspace
''' }
wait_for = [{ client = 'workspace:FindFirstChild("PromptProbe") and game.Players.LocalPlayer.Character and game.Players.LocalPlayer.Character:FindFirstChild("HumanoidRootPart")' }]

[[step]]
id = "approach"
goto = { to = "Workspace.PromptProbe", offset = [0, 3, 5] }
wait_for = [{ client = '(game.Players.LocalPlayer.Character:GetPivot().Position - workspace.PromptProbe.Position).Magnitude < 8' }]

[[step]]
id = "hold"
prompt = "Workspace.PromptProbe.Check"
wait_for = [{ server = 'game.Players:GetPlayers()[1]:GetAttribute("PromptTriggered") == true' }]
`;

const verify = Effect.gen(function* () {
  const commit = yield* reviewCommit(workspace);
  assert(commit, "The fixture must start at a clean commit.");
  const host = yield* StudioHost.make(home, {
    desktop: "hidden",
    pluginSource: resolve("apps/studio-plugin/Companion.lua"),
  });
  const gateway = yield* Gateway.make(home, host.tools);
  const grant = gateway.issue(workspace);
  yield* Effect.addFinalizer(() => Effect.sync(grant.revoke));
  const rounds = new Set<string>();
  const call = async (scenario: string) => {
    const response = await fetch(grant.url, {
      method: "POST",
      headers: { authorization: "Bearer " + grant.token, "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "playtest", arguments: { scenario } },
      }),
    });
    assert.equal(response.status, 200);
    const { result } = Schema.decodeUnknownSync(
      Schema.Struct({
        result: Schema.Struct({
          isError: Schema.Literal(false),
          structuredContent: Schema.Unknown,
          content: Schema.Array(Schema.Unknown),
        }),
      }),
    )(await response.json());
    return result;
  };
  const run = (scenario: string, expectedCommit: string | null = commit) =>
    Effect.promise(async () => {
      const result = await call(scenario);
      assert(
        Schema.is(Schema.Struct({ build: Schema.Unknown }))(result.structuredContent),
        JSON.stringify(result.structuredContent),
      );
      const report = decode(result.structuredContent);
      console.log(
        scenario,
        report.verdict,
        report.reasons.map((reason) => reason.code),
        report.build.scripts,
        "scripts",
      );
      assert.equal(report.scenario, scenario);
      assert(!rounds.has(report.round));
      rounds.add(report.round);
      for (const role of ["server", "client"] as const) {
        assert.equal(report[role].marker, role + "@" + report.round);
        assert(report[role].entries > 0);
      }
      const proof = join(home, "playtests", report.round);
      const stored: unknown = JSON.parse(await readFile(join(proof, "report.json"), "utf8"));
      assert.deepEqual(decode(stored), report);
      const { scripts, commit: recordedCommit } = decodeScripts(stored);
      assert.equal(recordedCommit, expectedCommit);
      const matching = (await reviewEvidence(home, owner, commit)).find(
        (item) => item.scenario === scenario && item.round === report.round,
      );
      if (expectedCommit === null) assert.equal(matching, undefined);
      else assert.equal(matching?.verdict, report.verdict, "Missing review result for " + scenario);
      assert.equal(report.build.startedAt, report.build.lastBuildStartedAt);
      assert.equal(scripts.before.length, report.build.scripts);
      for (const stage of ["edit", "server", "after"] as const)
        assert.deepEqual(mismatches(scripts.before, scripts[stage], stage === "server"), []);
      const expected = await readScenario(folder, scenario);
      if (report.verdict === "PASS") {
        assert.deepEqual(
          report.steps.map(({ id, outcome, checks }) => ({ id, outcome, checks })),
          expected.step.map((step) => ({
            id: step.id,
            outcome: "passed",
            checks: Array.from({ length: step.wait_for.length + step.expect.length }, () => true),
          })),
        );
        for (const step of report.steps) assert.equal(step.observed.length, step.checks.length);
        if (scenario === "loop")
          assert.deepEqual(report.steps.find((step) => step.id === "press-once")?.observed, [
            { server: true },
            { client: 1 },
            { server: 1, client: 1 },
            { matched: true },
          ]);
        assert.deepEqual(report.reasons, []);
        assert.deepEqual(report.server.errors, []);
        assert.deepEqual(report.client.errors, []);
        assert.equal(report.arrangements, expected.step.filter((step) => step.arrange).length);
      }
      const text = { type: "text", text: JSON.stringify(result.structuredContent) };
      const captures = expected.step.flatMap((step) => (step.screenshot ? [step.screenshot] : []));
      const images = await Promise.all(
        captures.map(async (name) => {
          const png = await readFile(join(proof, name + ".png"));
          assert.equal(png.toString("hex", 0, 8), "89504e470d0a1a0a");
          const capture = reviewCapture(home, owner, commit, report.round, name);
          if (expectedCommit === null) await assert.rejects(capture, /capture is unavailable/);
          else assert.equal(await capture, png.toString("base64"));
          return { type: "image", data: png.toString("base64"), mimeType: "image/png" };
        }),
      );
      if (scenario === "loop") assert.notEqual(images[0]?.data, images[1]?.data);
      assert.deepEqual(result.content, [text, ...images]);
      return report;
    });
  const pass = Effect.fnUntraced(function* (scenario: string) {
    const report = yield* run(scenario);
    assert.equal(report.verdict, "PASS", JSON.stringify(report.reasons));
  });

  const initial = yield* build(home, folder);
  assert(!initial.isError, JSON.stringify(initial.structuredContent));
  const compiler = yield* host.startCompiler(workspace);
  assert(!host.connected(threadId, folder));
  yield* pass("boot");
  const attached = host.connected(threadId, folder);
  assert(attached);
  assert.equal(attached.sessionId, compiler.sessionId);
  yield* host.close(threadId);
  assert(attached.exited());
  assert(yield* Effect.promise(compiler.running));
  yield* host.stopCompiler(threadId);
  console.log("Boot used the compiler session. Closing Studio left the compiler running.");

  yield* pass("loop");
  const session = host.connected(threadId, folder);
  assert(session);
  yield* pass("boot");
  yield* pass("loop");
  console.log("Boot and loop passed on fresh and reused Studios.");

  for (const scenario of Object.keys(faults)) {
    const report = yield* run(scenario);
    const failed = scenario.startsWith("false-");
    assert.equal(report.verdict, failed ? "FAIL" : "INCONCLUSIVE");
    assert.deepEqual(
      report.reasons.map((r) => r.code),
      [failed ? "expectation-false" : "step-did-not-finish"],
    );
    if (scenario === "missing-button") assert.match(report.reasons[0]!.message, /NoSuchButton/);
    if (scenario === "expression-error") assert.match(report.reasons[0]!.message, /bad expression/);
  }
  yield* pass("jump");

  for (const role of ["server", "client"] as const) {
    const main = join(folder, "src", role, "main." + role + ".ts");
    const path =
      role === "server"
        ? ["ServerScriptService", "TS", "main"]
        : ["StarterPlayer", "StarterPlayerScripts", "TS", "main"];
    const original = yield* Effect.promise(() => readFile(main, "utf8"));
    const change = Effect.fnUntraced(function* (fault: boolean) {
      const source = fault ? original + '\ntask.defer(() => error("' + marker + '"));\n' : original;
      yield* Effect.promise(() => writeFile(main, source));
      const compiled = yield* build(home, folder);
      assert(!compiled.isError, JSON.stringify(compiled.structuredContent));
      const deadline = Date.now() + 15000;
      do {
        const { properties } = yield* Effect.promise(() =>
          session.query({ path, properties: ["Source"] }),
        );
        if (properties.Source?.includes(marker) === fault) return;
        yield* Effect.sleep("250 millis");
      } while (Date.now() < deadline);
      assert.fail("Studio did not sync the changed " + role + " script.");
    });
    yield* change(true);
    const fault = yield* run("boot", null);
    assert.equal(fault.verdict, "FAIL");
    assert(fault.reasons.some((r) => r.code === "script-error" && r.message.includes(marker)));
    assert(fault[role].errors.some((message) => message.includes(marker)));
    console.log("Detected the injected", role, "error.");
    yield* change(false);
  }

  yield* Effect.promise(async () => {
    const script = "game.ReplicatedStorage.TS.config";
    const { output } = await session.run("return " + script + ".Source");
    await session.run(script + '.Source = "return {}"');
    try {
      const stale = await call("boot");
      const report = decodeStale(stale.structuredContent);
      assert.match(report.reasons[0].message, /ReplicatedStorage.*TS.*config/);
      const latest = (await reviewEvidence(home, owner, commit)).find(
        (item) => item.scenario === "boot",
      );
      assert.equal(latest?.verdict, "INCONCLUSIVE");
      console.log("Changed Studio source", report.verdict, report.reasons);
    } finally {
      await session.run(script + ".Source = " + JSON.stringify(output));
    }
  });
  yield* pass("boot");
  console.log("Historical acceptance cases passed (10/10).");
  yield* pass("prompt");
  assert.equal(host.connected(threadId, folder), session);
  yield* host.close(threadId);
  assert(session.exited());
  console.log("Verified", rounds.size, "Play rounds. Both managed Studios exited.");
});

try {
  await cp("packages/game-template/template", folder, {
    recursive: true,
    filter: (path) =>
      !["node_modules", ".forge", "out", "include", ".git"].includes(basename(path)),
  });
  execFileSync("git", ["init", "--quiet"], { cwd: folder });
  const scenarios = join(folder, "scenarios");
  await Promise.all(
    Object.entries(faults).map(([name, body]) =>
      writeFile(
        join(scenarios, name + ".toml"),
        `format = 1\nsummary = "Check ${name}."\n[[step]]\nid = "${name}"\n${body}\n`,
      ),
    ),
  );
  await writeFile(join(scenarios, "jump.toml"), jump);
  await writeFile(join(scenarios, "prompt.toml"), prompt);
  execFileSync("git", ["add", "--all"], { cwd: folder, stdio: "pipe" });
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Hephaistos",
      "-c",
      "user.email=hephaistos@localhost",
      "commit",
      "--no-gpg-sign",
      "-m",
      "Create playtest fixture",
    ],
    { cwd: folder, stdio: "pipe" },
  );
  await Effect.runPromise(Effect.scoped(verify));
} finally {
  if (await hasOwner(home)) console.error("Retained Studio ownership record in", home);
  else await rm(home, { recursive: true, force: true, maxRetries: 3 });
}
