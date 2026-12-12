import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { StudioPlugin } from "@hephaistos/contracts";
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

async function contentFolder(plugins: string, env: NodeJS.ProcessEnv) {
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
  return join(dirname(executable), "content");
}

async function toolbarIcon(content: string, pluginSource: string, name: string) {
  const ico = await readFile(join(dirname(pluginSource), "../desktop/resources", name));
  const png = toolbarPng(ico);
  if (!png) return undefined;
  const filename = "Hephaistos-" + hash(png) + ".png";
  const path = join(content, filename);
  const current = await readOptional(path);
  if (current && !current.equals(png)) return undefined;
  return { uri: "rbxasset://" + filename, path, png, missing: !current };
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

const panelSetting = (home: string) => join(home, "studio-open-panel");
export const opensPanel = async (home: string) => Boolean(await readOptional(panelSetting(home)));
export const setOpenPanel = (home: string, open: boolean) =>
  open ? writeFile(panelSetting(home), "1") : rm(panelSetting(home), { force: true });

const header = (body: Buffer) => Buffer.from("-- Hephaistos companion " + hash(body) + "\n");

async function inspect(pluginSource: string, env: NodeJS.ProcessEnv) {
  const plugins = pluginFolder(env);
  const path = join(plugins, "Hephaistos.lua");
  const source = await readFile(pluginSource, "utf8");
  const content = await contentFolder(plugins, env).catch(() => undefined);
  const icons = content
    ? await Promise.all(
        ["icon.ico", "icon-dev.ico"].map((name) =>
          toolbarIcon(content, pluginSource, name).catch(() => undefined),
        ),
      )
    : [];
  const body = Buffer.from(
    `local version = "${companionVersion}"\nlocal iconUri = "${icons[0]?.uri ?? ""}"\nlocal devIconUri = "${icons[1]?.uri ?? ""}"\n${source}`,
  );
  const bytes = Buffer.concat([header(body), body]);
  const current = await readOptional(path);
  let status: StudioPlugin["status"] = "missing";
  let installedVersion: string | null = null;
  if (current) {
    const start = current.indexOf(10) + 1;
    const installed = current.subarray(start);
    if (current.subarray(0, start).equals(header(installed))) {
      installedVersion =
        /^local version = "(\d+\.\d+\.\d+)"\n/.exec(installed.toString())?.[1] ?? null;
    }
    if (!installedVersion) status = "conflict";
    else if (installedVersion.localeCompare(companionVersion, "en", { numeric: true }) > 0)
      status = "newer";
    else if (!current.equals(bytes)) status = "update";
    else status = icons.some((icon) => icon?.missing) ? "repair" : "current";
  }
  return { status, path, bytes, icons, installedVersion, current };
}

export async function studioPlugin(
  home: string,
  pluginSource: string,
  env: NodeJS.ProcessEnv,
): Promise<StudioPlugin> {
  const { status, path, installedVersion } = await inspect(pluginSource, env);
  return {
    status,
    path,
    installedVersion,
    bundledVersion: companionVersion,
    isDev: Boolean(env["HEPHAISTOS_DEV_SERVER_URL"]),
    openPanel: await opensPanel(home),
  };
}

export async function installPlugin(pluginSource: string, env: NodeJS.ProcessEnv) {
  const { status, path, bytes, icons, current } = await inspect(pluginSource, env);
  if (status === "current") return;
  if (status === "conflict")
    throw new StudioError({ message: "Refusing to overwrite an unfamiliar or edited " + path });
  if (status === "newer")
    throw new StudioError({
      message: "A newer Studio plugin is installed. Update Hephaistos to connect.",
    });
  await Promise.all(
    icons.map(async (icon) => {
      if (icon?.missing) await publish(icon.path, icon.png, false).catch(() => undefined);
    }),
  );
  if (status === "repair") return;
  await mkdir(dirname(path), { recursive: true });
  if (current) {
    const latest = await readOptional(path);
    if (latest?.equals(bytes)) return;
    if (!latest?.equals(current))
      throw new StudioError({
        message: "The Studio plugin changed during installation. Check again.",
      });
  }
  await publish(path, bytes, status === "update");
}
