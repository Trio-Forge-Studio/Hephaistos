import { createHash, createHmac, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import { prepareOwner, readOwner } from "./Ownership.ts";
import { createStudio, recoverStudio } from "./Studio.ts";

const execute = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({
  execFile: Object.assign(vi.fn(), { [Symbol.for("nodejs.util.promisify.custom")]: execute }),
}));

async function orphan(icon?: { version: string; hash: string }) {
  const home = await realpath(await mkdtemp(join(tmpdir(), "studio recovery ")));
  onTestFinished(() => rm(home, { recursive: true, force: true }));
  const threadId = randomUUID();
  const worktree = join(home, "worktrees", threadId);
  const plugins = join(home, "AppData", "Local", "Roblox", "Plugins");
  await mkdir(worktree, { recursive: true });
  await mkdir(plugins, { recursive: true });
  const sessionId = randomUUID();
  const session = await (await prepareOwner(home, threadId, worktree))(sessionId);
  const owner = { ...session, pluginId: randomUUID(), ...(icon && { icon }) };
  const key = await readFile(join(home, "studio-owner.key"));
  const signature = createHmac("sha256", key).update(JSON.stringify(owner)).digest("hex");
  await writeFile(
    join(home, "studio-owner-" + threadId + ".json"),
    JSON.stringify({ owner, signature }),
  );
  const plugin = join(plugins, `Hephaistos-${sessionId}.lua`);
  await writeFile(plugin, "-- Hephaistos " + owner.pluginId + "\n");
  const recover = () => recoverStudio(home, { USERPROFILE: home });
  const commands: string[] = [];
  const status = { sessionId };
  execute
    .mockReset()
    .mockImplementation(async (file: string, args: string[], options: { cwd: string }) => {
      expect(file).toBe("bun");
      expect(options.cwd).toBe(worktree);
      expect(args.slice(0, 2)).toEqual(["x", "forge"]);
      const command = args[2] ?? "";
      commands.push(command);
      if (command === "--version") return { stdout: "2.4.1" };
      const data = command === "status" ? status : { sessionId, status: "stopped" };
      return { stdout: JSON.stringify({ ok: true, data }) };
    });
  return { home, worktree, plugin, plugins, recover, commands, status, threadId, owner };
}

test.each([true, false])(
  "recovery removes only its original toolbar icon (replaced: %s)",
  async (replaced) => {
    const version = "version-0123456789abcdef";
    const hash = createHash("sha256").update("original").digest("hex");
    const { plugins, owner, recover } = await orphan({ version, hash });
    const folder = join(plugins, "..", "Versions", version, "content");
    await mkdir(folder, { recursive: true });
    const icon = join(folder, `Hephaistos-${owner.pluginId}.png`);
    const other = join(folder, `Hephaistos-${randomUUID()}.png`);
    await writeFile(icon, replaced ? "replacement" : "original");
    await writeFile(other, "original");
    await recover();
    if (replaced) await expect(readFile(icon, "utf8")).resolves.toBe("replacement");
    else await expect(readFile(icon)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(other, "utf8")).resolves.toBe("original");
  },
);

test("restart stops only the recorded Forge session and removes only its plugin once", async () => {
  const { home, plugin, plugins, recover, commands } = await orphan();
  const unrelated = join(plugins, `Hephaistos-${randomUUID()}.lua`);
  await writeFile(unrelated, "unrelated");
  await recover();
  await recover();
  expect(commands).toEqual(["--version", "status", "down"]);
  expect(await readOwner(home)).toBeUndefined();
  await expect(readFile(plugin)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await readFile(unrelated, "utf8")).toBe("unrelated");
});

test("a replacement plugin survives teardown", async () => {
  const { plugin, recover } = await orphan();
  await writeFile(plugin, "replacement");
  await recover();
  expect(await readFile(plugin, "utf8")).toBe("replacement");
});

test("a different Forge session is never stopped", async () => {
  const { status, recover, commands } = await orphan();
  status.sessionId = randomUUID();
  await expect(recover()).rejects.toThrow("Forge session changed");
  expect(commands).toEqual(["--version", "status"]);
});

test("a modified record cannot authorize Forge or plugin removal", async () => {
  const { home, recover, commands, plugin, status, threadId } = await orphan();
  const path = join(home, "studio-owner-" + threadId + ".json");
  await writeFile(path, (await readFile(path, "utf8")).replace(status.sessionId, randomUUID()));
  await expect(recover()).rejects.toThrow("Cannot verify");
  expect(commands).toEqual([]);
  await expect(readFile(plugin)).resolves.toBeDefined();
});

test("replacing the worktree invalidates ownership", async () => {
  const { worktree, recover, commands } = await orphan();
  await rename(worktree, worktree + "-original");
  await mkdir(worktree);
  await expect(recover()).rejects.toThrow("Cannot verify");
  expect(commands).toEqual([]);
});

test("failed teardown retains the record until Forge confirms the session is gone", async () => {
  const { home, recover, plugin } = await orphan();
  execute.mockResolvedValueOnce({ stdout: "2.4.1" }).mockRejectedValueOnce(new Error("offline"));
  await expect(recover()).rejects.toThrow("offline");
  expect(await readOwner(home)).toBeDefined();
  await expect(readFile(plugin)).rejects.toMatchObject({ code: "ENOENT" });
  execute.mockResolvedValueOnce({ stdout: "2.4.1" }).mockResolvedValueOnce({
    stdout: JSON.stringify({ ok: false, error: { code: "not_running" } }),
  });
  await recover();
  expect(await readOwner(home)).toBeUndefined();
  expect(execute).toHaveBeenCalledTimes(4);
});

test("the launch is recoverable before Forge opens Studio", async () => {
  const { home, worktree, recover } = await orphan();
  await recover();
  const threadId = randomUUID();
  const folder = join(home, "worktrees", threadId);
  await mkdir(folder);
  const sessionId = randomUUID();
  const pluginSource = join(worktree, "source.lua");
  await writeFile(pluginSource, "return");
  const success = (data: unknown) => ({ stdout: JSON.stringify({ ok: true, data }) });
  let recorded: string | undefined;
  execute
    .mockReset()
    .mockResolvedValueOnce({ stdout: "2.4.1" })
    .mockResolvedValueOnce({ stdout: "Rojo 7.7.1" })
    .mockResolvedValueOnce({
      stdout: JSON.stringify({ ok: false, error: { code: "not_running" } }),
    })
    .mockResolvedValueOnce(success({ sessionId, started: true }))
    .mockImplementationOnce(async () => {
      recorded = (await readOwner(home))?.sessionId;
      throw new Error("launch failed");
    })
    .mockResolvedValueOnce(success({ sessionId }))
    .mockResolvedValueOnce(success({ sessionId, status: "stopped" }));
  await expect(
    createStudio({
      dataDirectory: home,
      threadId,
      worktree: folder,
      env: { USERPROFILE: home },
      pluginSource,
    }),
  ).rejects.toThrow("launch failed");
  expect(recorded).toBe(sessionId);
  expect(
    await readFile(join(home, "AppData", "Local", "Roblox", "Plugins", "Hephaistos.lua"), "utf8"),
  ).toContain("return");
  expect(await readOwner(home)).toBeUndefined();
});

test("recovery leaves another thread's active session and record intact", async () => {
  const { home, commands } = await orphan();
  const active = randomUUID();
  const folder = join(home, "worktrees", active);
  await mkdir(folder);
  await (
    await prepareOwner(home, active, folder)
  )(randomUUID());
  await recoverStudio(home, { USERPROFILE: home }, new Set([active]));
  expect(commands).toEqual(["--version", "status", "down"]);
  expect((await readOwner(home))?.threadId).toBe(active);
});
test("an M0 ownership file still recovers after migration", async () => {
  const { home, threadId, recover } = await orphan();
  await rename(join(home, "studio-owner-" + threadId + ".json"), join(home, "studio-owner.json"));
  await recover();
  expect(await readOwner(home)).toBeUndefined();
});
