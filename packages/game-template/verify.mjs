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
  const scenario = Bun.TOML.parse(read("scenarios/boot.toml"));
  assert.deepEqual(scenario.step[1].wait_for, [
    { text: "Count 0", at: "PlayerGui.Counter.Panel.Count" },
  ]);
  writeFileSync(join(cwd, "src/client/raw.tsx"), 'export const raw = <textlabel Text="Bad" />;');
  assert.match(run("bun", ["run", "lint"], 1), /no-raw-text/);
  console.log(
    "PASS: receipt replay, locked toolchain, lint, compile, place contents, boot scenario format and raw text rejection",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
