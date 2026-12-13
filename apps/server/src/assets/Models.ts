import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ThreadError } from "@hephaistos/contracts";

import { problem } from "../threads/Conversation.ts";
import { blenderProp, blenderVersion } from "./BlenderProp.ts";
import type { BlenderJob } from "./Script.ts";
import type { Output } from "./Generate.ts";

const modelLimit = 32 * 1024 * 1024;
const previewPrefix = "data:image/png;base64,";
const previewLimit = Math.floor((160 * 1024 - previewPrefix.length) / 4) * 3;

const presets = [
  { pattern: /\b(?:crystals?|gems?|geodes?|ore)\b/i, id: "crystal", name: "Crystal cluster" },
  { pattern: /\b(?:mushrooms?|toadstools?|fungi)\b/i, id: "mushroom", name: "Mushroom cluster" },
  { pattern: /\b(?:pines?|trees?|firs?|spruces?)\b/i, id: "pine", name: "Pine tree" },
  { pattern: /\b(?:barrels?|casks?|kegs?)\b/i, id: "barrel", name: "Stave barrel" },
  { pattern: /\b(?:rocks?|boulders?|stones?)\b/i, id: "rock", name: "Boulder cluster" },
] as const;
const crate = { id: "crate", name: "Supply crate" } as const;
const colors = [
  { pattern: /\b(?:teal|turquoise|cyan|aqua)\b/i, id: "teal" },
  { pattern: /\b(?:amber|gold|orange|yellow)\b/i, id: "amber" },
  { pattern: /\b(?:red|crimson|scarlet)\b/i, id: "red" },
  { pattern: /\b(?:green|emerald|lime)\b/i, id: "green" },
  { pattern: /\b(?:blue|navy|indigo)\b/i, id: "blue" },
  { pattern: /\b(?:purple|violet|lavender|pink)\b/i, id: "purple" },
  { pattern: /\b(?:gr[ae]y|silver)\b/i, id: "gray" },
] as const;

function validFbx(bytes: Buffer) {
  return (
    (bytes.length > 27 &&
      bytes.toString("latin1", 0, 23) === "Kaydara FBX Binary  \u0000\u001a\u0000") ||
    (bytes.toString("ascii", 0, 6) === "; FBX " &&
      bytes.subarray(0, 1024).includes("FBXHeaderExtension:"))
  );
}

function previewData(bytes: Buffer) {
  if (
    bytes.length < 45 ||
    bytes.length > previewLimit ||
    bytes.toString("hex", 0, 16) !== "89504e470d0a1a0a0000000d49484452" ||
    bytes.toString("hex", bytes.length - 12) !== "0000000049454e44ae426082"
  ) {
    return "";
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width === 0 || height === 0 || width > 512 || height > 512) return "";
  return previewPrefix + bytes.toString("base64");
}

let blenderBusy = false;

function renderBlender(
  directory: string,
  preset: string,
  color: string,
  seed: number,
  signal: AbortSignal,
) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(?:PATH|SystemRoot|WINDIR|SystemDrive|TEMP|TMP|TMPDIR|LANG)$/i.test(key),
    ),
  );
  env.BLENDER_USER_RESOURCES = join(directory, "profile");
  return new Promise<number | null>((resolve, reject) => {
    const child = spawn(
      "blender",
      [
        "--background",
        "--factory-startup",
        "--disable-autoexec",
        "--offline-mode",
        "--threads",
        "2",
        "--python-exit-code",
        "1",
        "--python",
        join(directory, "prop.py"),
        "--",
        preset,
        color,
        String(seed),
      ],
      { cwd: directory, env, signal, killSignal: "SIGKILL", windowsHide: true, stdio: "ignore" },
    );
    let launchError: NodeJS.ErrnoException | undefined;
    child.once("error", (error: NodeJS.ErrnoException) => {
      launchError = error;
    });
    child.once("close", (code) => {
      if (launchError?.code === "ENOENT") {
        reject(problem(`Install Blender ${blenderVersion} and add blender to PATH.`));
      } else {
        resolve(code);
      }
    });
  });
}

async function localFile(path: string, maxBytes: number) {
  if ((await stat(path)).size > maxBytes) throw problem("Blender output exceeds the size limit.");
  return readFile(path);
}

export async function blenderModel(job: BlenderJob, signal?: AbortSignal): Promise<Output> {
  if (signal?.aborted) throw problem("Blender generation was cancelled.");
  if (blenderBusy) throw problem("Blender is already generating a model.");
  const preset =
    job.type === "preset"
      ? (presets.find((option) => option.pattern.test(job.prompt)) ?? crate)
      : undefined;
  const color =
    job.type === "preset"
      ? (colors.find((option) => option.pattern.test(job.prompt))?.id ?? "")
      : "";
  const deadline = AbortSignal.timeout(45_000);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  blenderBusy = true;
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), "hephaistos-blender-"));
    if (job.type === "script")
      await writeFile(join(directory, "mesh.py"), job.script, { flag: "wx", signal: stop });
    await writeFile(join(directory, "prop.py"), blenderProp(job.type === "script"), {
      flag: "wx",
      signal: stop,
    });
    const code = await renderBlender(directory, preset?.id ?? "", color, job.seed, stop);
    stop.throwIfAborted();
    if (code === 78) throw problem(`Blender ${blenderVersion} is required.`);
    if (code === 79)
      throw problem(
        "Blender script: " + (await localFile(join(directory, "error.txt"), 8192)).toString("utf8"),
      );
    if (code !== 0) throw problem("Blender could not render the model.");
    const [bytes, png] = await Promise.all([
      localFile(join(directory, "model.fbx"), modelLimit),
      localFile(join(directory, "preview.png"), previewLimit),
    ]);
    stop.throwIfAborted();
    const preview = previewData(png);
    if (!validFbx(bytes) || !preview)
      throw problem("Blender produced an invalid model or preview.");
    return {
      bytes,
      mime: "model/fbx",
      preview,
      model: `Blender ${blenderVersion}` + (preset ? ` · ${preset.name} preset` : ""),
      name: preset?.name ?? "3D model",
    };
  } catch (error) {
    if (signal?.aborted) throw problem("Blender generation was cancelled.");
    if (deadline.aborted) throw problem("Blender generation timed out.");
    if (error instanceof ThreadError) throw error;
    throw problem("Blender could not generate the model files.");
  } finally {
    try {
      if (directory) {
        await rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => {
          throw problem("Blender could not clean up its temporary files.");
        });
      }
    } finally {
      blenderBusy = false;
    }
  }
}
