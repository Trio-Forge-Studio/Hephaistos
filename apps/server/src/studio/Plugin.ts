import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { companionVersion, StudioError } from "./Companion.ts";
import { readOptional } from "./Ownership.ts";

export const bundledPlugin = () => resolve(__dirname, "../../studio-plugin/Companion.lua");

export function pluginFolder(env: NodeJS.ProcessEnv) {
  if (!env.USERPROFILE) throw new StudioError({ message: "Missing Windows user profile" });
  return join(env.USERPROFILE, "AppData", "Local", "Roblox", "Plugins");
}

const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function publish(path: string, bytes: Buffer, replace: boolean) {
  const temp = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temp, bytes, { flag: "wx" });
    if (replace) await rename(temp, path);
    else
      await link(temp, path).catch(async (error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST" || !(await readOptional(path))?.equals(bytes)) throw error;
      });
  } finally {
    await rm(temp, { force: true });
  }
}

async function toolbarIcon(plugins: string, pluginSource: string, env: NodeJS.ProcessEnv) {
  if (!env.SystemRoot) return undefined;
  const { stdout } = await promisify(execFile)(
    join(env.SystemRoot, "System32", "reg.exe"),
    ["query", String.raw`HKCU\Software\Classes\roblox-studio\shell\open\command`, "/ve"],
    { windowsHide: true },
  );
  const executable = stdout.match(/"([^"]+\\RobloxStudioBeta\.exe)"/i)?.[1];
  if (!executable) return undefined;
  const version = basename(dirname(executable));
  if (
    !/^version-[a-f0-9]+$/i.test(version) ||
    dirname(dirname(executable)).toLowerCase() !== join(plugins, "..", "Versions").toLowerCase()
  )
    return undefined;
  const name = env["HEPHAISTOS_DEV_SERVER_URL"] ? "icon-dev.ico" : "icon.ico";
  const ico = await readFile(join(dirname(pluginSource), "../desktop/resources", name));
  const png = toolbarPng(ico);
  if (!png) return undefined;
  const filename = "Hephaistos-" + hash(png) + ".png";
  const path = join(dirname(executable), "content", filename);
  const current = await readOptional(path);
  if (!current) await publish(path, png, false);
  else if (!current.equals(png)) return undefined;
  return "rbxasset://" + filename;
}

function toolbarPng(ico: Buffer) {
  const count = ico.readUInt16LE(4);
  for (let i = 0; i < count; i++) {
    const entry = 6 + i * 16;
    if (ico[entry] !== 32 || ico[entry + 1] !== 32) continue;
    const start = ico.readUInt32LE(entry + 12);
    const png = ico.subarray(start, start + ico.readUInt32LE(entry + 8));
    return png.readUInt32BE(0) === 0x89504e47 ? png : undefined;
  }
  return undefined;
}

export async function installPlugin(pluginSource: string, env: NodeJS.ProcessEnv) {
  const plugins = pluginFolder(env);
  const path = join(plugins, "Hephaistos.lua");
  const source = await readFile(pluginSource, "utf8");
  const icon = await toolbarIcon(plugins, pluginSource, env).catch(() => undefined);
  const current = await readOptional(path);
  const header = (body: Buffer) => Buffer.from("-- Hephaistos companion " + hash(body) + "\n");
  if (current) {
    const start = current.indexOf(10) + 1;
    if (!current.subarray(0, start).equals(header(current.subarray(start))))
      throw new StudioError({ message: "Refusing to overwrite an unfamiliar or edited " + path });
  }
  const body = Buffer.from(
    `local version = "${companionVersion}"\nlocal isDev = ${Boolean(env["HEPHAISTOS_DEV_SERVER_URL"])}\nlocal iconUri = "${icon ?? ""}"\n${source}`,
  );
  const bytes = Buffer.concat([header(body), body]);
  if (current?.equals(bytes)) return;
  await mkdir(plugins, { recursive: true });
  await publish(path, bytes, Boolean(current));
}
