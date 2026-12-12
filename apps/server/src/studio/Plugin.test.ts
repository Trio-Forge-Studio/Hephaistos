import { mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { installPlugin, pluginFolder } from "./Plugin.ts";

async function setup() {
  const home = await mkdtemp(join(tmpdir(), "companion-"));
  onTestFinished(() => rm(home, { recursive: true, force: true }));
  const env = { USERPROFILE: home };
  const folder = pluginFolder(env);
  const path = join(folder, "Hephaistos.lua");
  const source = join(home, "Companion.lua");
  await writeFile(source, "print('first')");
  const install = () => installPlugin(source, env);
  return { install, folder, path, source };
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
  const { install, path, source } = await setup();
  await install();
  const installed = await readFile(path, "utf8");
  await writeFile(source, "print('updated')");
  const local =
    kind === "edited" ? installed + "-- user change" : kind === "empty" ? "" : "print('unrelated')";
  await writeFile(path, local);
  await expect(install()).rejects.toThrow("unfamiliar or edited");
  expect(await readFile(path, "utf8")).toBe(local);
});
