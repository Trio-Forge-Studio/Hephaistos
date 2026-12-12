import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as Effect from "effect/Effect";
import { expect, it, onTestFinished } from "vitest";

import { prepare, provision, ToolchainError } from "./Toolchain.ts";

const pins = { "rbx-forge": "2.4.1", "roblox-ts": "3.0.0" };

function fixture(source: string) {
  const home = mkdtempSync(join(tmpdir(), "hephaistos tools "));
  onTestFinished(() => rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  const folder = join(home, "game & test");
  mkdirSync(folder);
  writeFileSync(join(folder, "package.json"), source);
  return { home, folder };
}

it.each([
  ["invalid JSON", "{", "JSON"],
  ["unversioned Forge", JSON.stringify({ dependencies: { "roblox-ts": "3.0.0" } }), "rbx-forge"],
  [
    "compiler range",
    JSON.stringify({ devDependencies: { ...pins, "roblox-ts": "^3.0.0" } }),
    "roblox-ts",
  ],
  ["missing lock", JSON.stringify({ devDependencies: pins }), "bun.lock"],
])("rejects %s before downloading tools", async (_, source, reason) => {
  const { home, folder } = fixture(source);
  const error = await Effect.runPromise(Effect.flip(prepare(home, folder)));
  expect(error).toBeInstanceOf(ToolchainError);
  expect(error.message).toContain(reason);
  expect(existsSync(join(home, "toolchain"))).toBe(false);
});

it.runIf(process.env.HEPHAISTOS_TEST_TOOLCHAIN === "1")(
  "installs and reuses private tools without running template scripts",
  async () => {
    const project = {
      devDependencies: pins,
      scripts: { postinstall: "bun -e \"Bun.write('ran-script','oops')\"" },
    };
    const { home, folder } = fixture(JSON.stringify(project));
    const tools = await Effect.runPromise(provision(home));
    const options = { cwd: folder, env: tools.env, encoding: "utf8", windowsHide: true } as const;
    execFileSync(tools.bun, ["install", "--lockfile-only", "--ignore-scripts"], options);
    const lock = join(folder, "bun.lock");
    const original = readFileSync(lock, "utf8");
    const ready = await Effect.runPromise(prepare(home, folder));
    expect(ready.bun.startsWith(home)).toBe(true);
    expect(ready.rojo.startsWith(home)).toBe(true);
    for (const [command, args, expected] of [
      ["bun", ["--version"], "1.4.5"],
      ["rojo", ["--version"], "Rojo 7.7.1"],
      ["bun", ["x", "forge", "--version"], "2.4.1"],
      ["bun", ["x", "rbxtsc", "--version"], "3.0.0"],
    ] as const) {
      expect(execFileSync(command, args, { ...options, env: ready.env }).trim()).toBe(expected);
    }
    writeFileSync(
      join(folder, "package.json"),
      JSON.stringify({ ...project, dependencies: { typescript: "5.6.3" } }),
    );
    expect(await Effect.runPromise(Effect.flip(prepare(home, folder)))).toBeInstanceOf(
      ToolchainError,
    );
    expect(readFileSync(lock, "utf8")).toBe(original);
    expect(existsSync(join(folder, "ran-script"))).toBe(false);
  },
  240_000,
);
