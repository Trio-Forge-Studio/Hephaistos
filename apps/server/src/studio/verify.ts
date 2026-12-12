import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { access, mkdir, mkdtemp, readFile, realpath, stat, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { inflateSync } from "node:zlib";
import * as Effect from "effect/Effect";
import { provision, versions } from "../toolchain/Toolchain.ts";
import { installPlugin, pluginFolder, setOpenPanel } from "./Plugin.ts";
import { readOwner } from "./Ownership.ts";
import { createStudio, recoverStudio } from "./Studio.ts";

const pluginSource = resolve("apps/studio-plugin/Companion.lua");
if (process.argv[2] === "--launch-child") {
  const [, , , home, id] = process.argv;
  assert(home && id);
  const studio = await createStudio({
    dataDirectory: home,
    threadId: id,
    worktree: join(home, "worktrees", id),
    env: process.env,
    pluginSource,
    desktop: "hidden",
  });
  console.log(studio.studio.pid);
  process.exit(0);
}

const dataDirectory = await realpath(await mkdtemp(join(tmpdir(), "hephaistos-studio-")));
const threadId = randomUUID();
const worktree = join(dataDirectory, "worktrees", threadId);
await mkdir(worktree, { recursive: true });
let safe = true;
try {
  const { env } = await Effect.runPromise(provision(dataDirectory));
  const openPanel = process.argv.includes("--panel");
  await setOpenPanel(dataDirectory, openPanel);
  await installPlugin(pluginSource, env);
  const plugin = join(pluginFolder(env), "Hephaistos.lua");
  const source = await readFile(plugin, "utf8");
  const installed = await stat(plugin);
  assert.match(source, /local iconUri = "rbxasset:\/\/Hephaistos-[a-f0-9]+\.png"/);
  assert.match(source, /local devIconUri = "rbxasset:\/\/Hephaistos-[a-f0-9]+\.png"/);
  const checkInstall = async (id: string) => {
    assert.equal((await stat(plugin)).mtimeMs, installed.mtimeMs);
    assert.equal(await readFile(plugin, "utf8"), source);
    await assert.rejects(access(join(pluginFolder(env), `Hephaistos-${id}.lua`)), {
      code: "ENOENT",
    });
  };
  const run = (file: string, ...args: string[]) =>
    promisify(execFile)(file, args, { cwd: worktree, env });
  const probe = join(worktree, "Probe.luau");
  const read = { path: ["ReplicatedStorage", "Probe"], properties: ["Source"] };
  await run("git", "init", "--quiet");
  await writeFile(
    join(worktree, "package.json"),
    JSON.stringify({ devDependencies: { "rbx-forge": versions["rbx-forge"] } }),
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
    threadId,
    dataDirectory,
    worktree,
    env,
    pluginSource,
    desktop: "hidden" as const,
  };
  if (process.argv.includes("--recover")) {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [import.meta.filename, "--launch-child", dataDirectory, threadId],
      { env },
    );
    const pid = Number(stdout.trim());
    assert(Number.isSafeInteger(pid) && pid > 0);
    const owner = await readOwner(dataDirectory);
    assert(owner);
    await checkInstall(owner.sessionId);
    process.kill(pid, 0);
    await recoverStudio(dataDirectory, env);
    assert.equal(await readOwner(dataDirectory), undefined);
    await checkInstall(owner.sessionId);
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    console.log(
      "Recovered after owner exit. Studio exited, ownership cleared and installed plugin unchanged.",
    );
  }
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
    await assert.rejects(createStudio(options), /recovery is pending/);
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
    if (process.argv.includes("--bramble-bay")) {
      const args = [
        "apps/server/src/benchmarks/BrambleBay.ts",
        "--verify",
        "--studio",
        "--require-parallel",
      ];
      if (process.argv.includes("--confirm-low-memory")) args.push("--confirm-low-memory");
      console.log("Keeping the independent Studio open during Bramble Bay.");
      const benchmark = spawn(process.execPath, args, { stdio: "inherit", windowsHide: true });
      const [status] = await once(benchmark, "exit");
      assert.equal(status, 0, "Parallel Bramble Bay verification failed.");
      assert(!studio.exited());
      assert.equal((await studio.query(read)).properties.Source, edit);
      console.log(
        "Independent Studio returned its original marker after both Bramble Bay Studios exited.",
      );
    }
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
    await studio.run(`
      local panel
      for _, widget in game:GetService("PluginGuiService"):GetChildren() do
        if widget:IsA("DockWidgetPluginGui") and widget.Title == "Hephaistos" then
          assert(not panel, "Duplicate Hephaistos panels")
          panel = widget
        end
      end
      assert(panel and panel.Enabled == ${openPanel}, "Incorrect initial Hephaistos panel state")
      panel.Enabled = true
      repeat task.wait() until panel.AbsoluteSize.X > 0
      local mark = assert(panel:FindFirstChildWhichIsA("ImageLabel", true), "Missing anvil")
      local image = assert(mark.ImageContent.Object, "Missing anvil image")
      local pixel = image:ReadPixelsBuffer(Vector2.new(16, 10), Vector2.one)
      local expected = Color3.fromHex("${env["HEPHAISTOS_DEV_SERVER_URL"] ? "3061d9" : "ff8a4c"}")
      local color = Color3.fromRGB(buffer.readu8(pixel, 0), buffer.readu8(pixel, 1), buffer.readu8(pixel, 2))
      assert(color == expected and buffer.readu8(pixel, 3) == 255, "Wrong anvil color")
      local labels = {}
      for _, item in panel:GetDescendants() do
        if item:IsA("TextLabel") and item.Visible then
          assert(item.TextFits, "Clipped text in Hephaistos panel")
          table.insert(labels, item.Text)
        end
      end
      panel.Enabled = false
      assert(table.find(labels, "Connected"), "Missing connection status")
      assert(table.find(labels, "v${studio.companionVersion}"), "Incorrect companion version")
      assert(table.concat(labels, " "):match("127%.0%.0%.1:%d+"), "Missing local address")
    `);
    console.log("Opened and closed the paired Hephaistos panel");
  } finally {
    await Promise.all([studio.close(), studio.close()]);
    await checkInstall(studio.sessionId);
    await assert.rejects(studio.query(read), /offline/);
    assert.throws(() => process.kill(studio.studio.pid, 0), { code: "ESRCH" });
    console.log("Forge stopped. Studio exited and installed plugin unchanged.");
    safe = true;
  }
} finally {
  if (safe) await rm(dataDirectory, { recursive: true, force: true });
  else console.error("Retained for diagnosis", worktree);
}
