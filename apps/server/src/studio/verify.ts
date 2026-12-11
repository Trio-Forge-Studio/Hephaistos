import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { inflateSync } from "node:zlib";
import { createStudio } from "./Studio.ts";

const worktree = await mkdtemp(join(tmpdir(), "hephaistos-studio-"));
const env = { ...process.env };
const user = env.USERPROFILE;
assert(user);
const rojo = join(user, ".rokit", "tool-storage", "rojo-rbx", "rojo", "7.7.1");
const path = Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
env[path] = rojo + ";" + (env[path] ?? "");
const run = (file: string, ...args: string[]) =>
  promisify(execFile)(file, args, { cwd: worktree, env });
const probe = join(worktree, "Probe.luau");
const read = { path: ["ReplicatedStorage", "Probe"], properties: ["Source"] };
let safe = true;
try {
  await run("git", "init", "--quiet");
  await writeFile(
    join(worktree, "package.json"),
    JSON.stringify({ devDependencies: { "rbx-forge": "2.4.1" } }),
  );
  await writeFile(join(worktree, "rbx-forge.config.json"), JSON.stringify({ projectType: "luau" }));
  await writeFile(
    join(worktree, "default.project.json"),
    JSON.stringify({
      name: "HephaistosProbe",
      tree: { $className: "DataModel", ReplicatedStorage: { Probe: { $path: "Probe.luau" } } },
    }),
  );
  await writeFile(probe, "return 1");
  await run("bun", "install", "--ignore-scripts");
  safe = false;
  const options = {
    threadId: randomUUID(),
    worktree,
    env,
    pluginSource: resolve("apps/studio-plugin/Companion.lua"),
    desktop: "hidden" as const,
  };
  const studio = await createStudio(options);
  try {
    console.log(
      "Forge",
      studio.studio.status,
      "Rojo",
      studio.rojo.status,
      "port",
      studio.rojo.port,
    );
    console.log("Companion", studio.companionVersion, "paired with the launched Rojo session");
    await assert.rejects(
      createStudio({ ...options, threadId: randomUUID() }),
      /already has a Forge session/,
    );
    console.log("Rejected a second owner");
    await assert.rejects(studio.query({ path: ["Absent"] }), /Missing child/);
    assert.ok(
      (await studio.query({ path: ["ReplicatedStorage"] })).children.some(
        (child) => child.name === "Probe",
      ),
    );
    assert.equal((await studio.query(read)).properties.Source, "return 1");
    const edit = 'return "' + randomUUID() + '"';
    await writeFile(probe, edit);
    const deadline = Date.now() + 15000;
    async function check(): Promise<void> {
      const result = await studio.query(read);
      if (result.properties.Source === edit || Date.now() > deadline) {
        assert.equal(result.properties.Source, edit);
        console.log("ModuleScript.Source changed from return 1 to", edit);
        return;
      }
      await delay(250);
      return check();
    }
    await check();
    const marker = randomUUID();
    const output = await studio.run(
      `print("${marker}") return game.ReplicatedStorage.Probe.Source`,
    );
    assert.equal(output.output, edit);
    console.log("Edit Luau read the synced source");
    assert.ok((await studio.logs()).some((entry) => entry.message.includes(marker)));
    console.log("Found unique print in Studio logs");
    const capture = await studio.screenshot();
    const png = Buffer.from(capture.data, "base64");
    assert.equal(png.readUInt32BE(16), capture.width);
    assert.equal(png.readUInt32BE(20), capture.height);
    const rows = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
    assert.equal(rows.length, capture.height * (1 + 4 * capture.width));
    assert.ok(new Set(rows).size > 16, "Expected a non-uniform viewport");
    console.log("Captured PNG", capture.width, capture.height, png.length);
    await assert.rejects(studio.run('error("intentional")'), /intentional/);
    await assert.rejects(studio.run('return string.rep("x", 1048576)'), /exceeds/);
    await assert.rejects(
      studio.run('task.wait(12) workspace:SetAttribute("Late", true)'),
      /timed out/,
    );
    await delay(3000);
    assert.equal((await studio.run('return workspace:GetAttribute("Late")')).output, "nil");
    console.log("Recovered from errors, large output and cancelled yielding Luau");
  } finally {
    await Promise.all([studio.close(), studio.close()]);
    await assert.rejects(
      access(
        join(
          user ?? "",
          "AppData",
          "Local",
          "Roblox",
          "Plugins",
          `Hephaistos-${studio.sessionId}.lua`,
        ),
      ),
      { code: "ENOENT" },
    );
    await assert.rejects(studio.query(read), /offline/);
    assert.throws(() => process.kill(studio.studio.pid, 0), { code: "ESRCH" });
    console.log("Forge stopped. Studio PID exited.");
    safe = true;
  }
} finally {
  if (safe) await rm(worktree, { recursive: true, force: true });
  else console.error("Retained for diagnosis", worktree);
}
