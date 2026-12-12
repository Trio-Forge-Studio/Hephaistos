import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { grant } from "./template/src/server/purchases.ts";

const first = grant({ count: 1, receipts: {} }, "one", 10);
assert.deepEqual(first, { count: 11, receipts: { one: true } });
assert.deepEqual(grant(JSON.parse(JSON.stringify(first)), "one", 10), first);
assert.equal(grant(first, "two", 10).count, 21);

const cwd = mkdtempSync(join(tmpdir(), "hephaistos game "));
function run(command, args, expected = 0) {
  const { status, stdout, stderr, error } = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (error) throw error;
  assert.equal(status, expected, [command, ...args, stdout, stderr].join(" "));
  console.log(command, ...args, "exit", status);
  return stdout.trim();
}

try {
  cpSync(join(import.meta.dirname, "template"), cwd, { recursive: true });
  const read = (path) => readFileSync(join(cwd, path), "utf8");
  assert.equal(run("bun", ["--version"]), "1.4.5");
  run("bun", ["install", "--frozen-lockfile"]);
  run("git", ["init", "--initial-branch=main"]);
  run("git", ["add", "--all"]);
  run("git", [
    "-c",
    "user.name=Hephaistos",
    "-c",
    "user.email=hephaistos@localhost",
    "commit",
    "--no-gpg-sign",
    "-m",
    "Create game",
  ]);
  run("git", ["worktree", "add", "--detach", "thread"]);
  assert.equal(read("thread/CLAUDE.md").trim(), "@AGENTS.md");
  assert.match(read("thread/AGENTS.md"), /^# Hephaistos game pack 1\.2\.0\r?\n/);
  const skills = [
    "game-engineering",
    "game-verification",
    "luau-best-practices",
    "roblox-best-practices",
    "roblox-discovery",
    "roblox-monetization",
    "roblox-niches",
    "roblox-principle-leave-publishing-to-the-human",
    "roblox-principle-never-invent-player-numbers",
    "roblox-principle-platform-rules-win",
    "roblox-principle-protect-player-saves",
    "roblox-principle-server-authority",
    "roblox-progression",
    "roblox-retention",
    "roblox-thumbnail",
    "tdd",
    "typescript-best-practices",
  ];
  for (const agent of [".agents", ".claude"]) {
    const root = join("thread", agent, "skills");
    assert.deepEqual(readdirSync(join(cwd, root)).toSorted(), skills);
    for (const name of skills) {
      const path = join(root, name, "SKILL.md");
      const content = read(path).replaceAll("\r\n", "\n");
      assert.equal(
        content,
        read(join(".agents/skills", name, "SKILL.md")).replaceAll("\r\n", "\n"),
        path,
      );
      const [, header, body] = content.split(/^---$/m);
      const metadata = Bun.YAML.parse(header);
      assert.equal(metadata.name, name);
      assert.ok(metadata.description?.trim() && body.trim(), path);
    }
  }
  console.log(
    "PASS: game instructions and",
    skills.length,
    "skills for both agents in a Git worktree",
  );
  assert.equal(run("bun", ["x", "forge", "--version"]), "2.4.1");
  assert.equal(run("bun", ["x", "rbxtsc", "--version"]), "3.0.0");
  assert.equal(run("rojo", ["--version"]), "Rojo 7.7.1");
  const lint = JSON.parse(run("bun", ["run", "lint"]));
  assert.equal(
    lint.number_of_files,
    readdirSync(join(cwd, "src"), { recursive: true }).filter((name) => /\.tsx?$/.test(name))
      .length,
  );
  const compile = run("bun", ["run", "compile"])
    .split("\n")
    .map((line) => JSON.parse(line))
    .at(-1);
  assert.equal(compile.ok, true);
  assert.equal(compile.data.errors, 0);
  run("rojo", ["build", "default.project.json", "-o", "game.rbxlx"]);
  const place = read("game.rbxlx");
  for (const fragment of [
    'class="LocalScript"',
    'class="Script"',
    "Counter client started",
    "Counter server started",
    "ProfileStore.New",
    "ProcessReceipt",
  ])
    assert.ok(place.includes(fragment), fragment);
  assert.ok(!place.includes("counter-syncs"));
  const scenario = (name) => Bun.TOML.parse(read("thread/scenarios/" + name + ".toml")).step;
  const boot = scenario("boot");
  assert.deepEqual(boot[1].wait_for, [{ text: "Count 0", at: "PlayerGui.Counter.Panel.Count" }]);
  assert.equal(boot.at(-1).screenshot, "boot");
  const loop = scenario("loop");
  assert.equal(loop.find((step) => step.click)?.click, "PlayerGui.Counter.Panel.Press");
  assert.deepEqual(
    loop.filter((step) => step.screenshot).map((step) => step.screenshot),
    ["before", "after"],
  );
  assert.ok(!place.includes("press-once"));
  const duo = Bun.TOML.parse(read("thread/scenarios/duo.toml"));
  assert.equal(duo.settings.players, 2);
  assert.ok(duo.step.some((step) => step.player === 2 && step.expect));
  assert.equal(duo.step.at(-1).screenshot, "counters");
  assert.equal(scenario("film").find((step) => step.film)?.film.seconds, 3);
  assert.ok(!place.includes("SharedRound") && !place.includes("move-camera"));
  writeFileSync(join(cwd, "src/client/raw.tsx"), 'export const raw = <textlabel Text="Bad" />;');
  assert.match(run("bun", ["run", "lint"], 1), /no-raw-text/);
  console.log(
    "PASS: receipt replay, locked toolchain, lint, compile, place contents, boot, loop, duo and film scenarios and raw text rejection",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
