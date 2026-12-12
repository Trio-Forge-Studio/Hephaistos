import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { installPlugin, pluginFolder, setOpenPanel, studioPlugin } from "./Plugin.ts";

async function setup() {
  const home = await mkdtemp(join(tmpdir(), "companion-"));
  onTestFinished(() => rm(home, { recursive: true, force: true }));
  const env = { USERPROFILE: home };
  const folder = pluginFolder(env);
  const path = join(folder, "Hephaistos.lua");
  const source = join(home, "Companion.lua");
  await writeFile(source, "print('first')");
  const install = () => installPlugin(source, env);
  return { install, folder, path, source, home, env };
}

test("concurrent installs, relaunches, updates and repairs keep a single local plugin", async () => {
  const { install, folder, path, source } = await setup();
  await Promise.all([install(), install()]);
  const first = await readFile(path, "utf8");
  expect(first).toContain("print('first')");
  await utimes(path, 1, 1);
  await install();
  expect((await stat(path)).mtimeMs).toBe(1000);
  await writeFile(source, "print('updated')");
  await install();
  const updated = await readFile(path, "utf8");
  expect(updated).toContain("print('updated')");
  expect(updated).not.toContain("print('first')");
  await rm(path);
  await install();
  expect(await readFile(path, "utf8")).toBe(updated);
  expect(await readdir(folder)).toEqual(["Hephaistos.lua"]);
});

test.each(["edited", "unrelated", "empty"])("an %s file survives an update", async (kind) => {
  const { install, path, source, home, env } = await setup();
  await install();
  const installed = await readFile(path, "utf8");
  await writeFile(source, "print('updated')");
  const local =
    kind === "edited" ? installed + "-- user change" : kind === "empty" ? "" : "print('unrelated')";
  await writeFile(path, local);
  expect((await studioPlugin(home, source, env)).status).toBe("conflict");
  await expect(install()).rejects.toThrow("unfamiliar or edited");
  expect(await readFile(path, "utf8")).toBe(local);
});

test("development and production share the installation but keep separate panel preferences", async () => {
  const { home, source, env, path, folder } = await setup();
  const dev = { ...env, HEPHAISTOS_DEV_SERVER_URL: "http://localhost:5173/" };
  const devHome = join(home, "dev");
  await mkdir(devHome);
  const production = () => studioPlugin(home, source, env);
  const development = () => studioPlugin(devHome, source, dev);
  expect(await production()).toMatchObject({
    status: "missing",
    installedVersion: null,
    isDev: false,
  });
  await expect(readFile(path)).rejects.toMatchObject({ code: "ENOENT" });
  await Promise.all([installPlugin(source, env), installPlugin(source, dev)]);
  expect(await readdir(folder)).toEqual(["Hephaistos.lua"]);
  await utimes(path, 1, 1);
  await setOpenPanel(devHome, true);
  await Promise.all([installPlugin(source, dev), installPlugin(source, env)]);
  expect((await stat(path)).mtimeMs).toBe(1000);
  expect(await development()).toMatchObject({
    status: "current",
    path,
    isDev: true,
    openPanel: true,
  });
  expect(await production()).toMatchObject({
    status: "current",
    path,
    isDev: false,
    openPanel: false,
  });
  await setOpenPanel(devHome, false);
  expect((await development()).openPanel).toBe(false);
  await writeFile(source, "print('new bundle')");
  expect((await production()).status).toBe("update");
});

test("an older hub reports a newer plugin without replacing it", async () => {
  const { home, env, source, path, install } = await setup();
  await install();
  const body = 'local version = "1.100.0"\nreturn';
  const installed =
    "-- Hephaistos companion " + createHash("sha256").update(body).digest("hex") + "\n" + body;
  await writeFile(path, installed);
  expect(await studioPlugin(home, source, env)).toMatchObject({
    status: "newer",
    installedVersion: "1.100.0",
  });
  await expect(install()).rejects.toThrow("newer");
  expect(await readFile(path, "utf8")).toBe(installed);
});
