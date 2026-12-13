import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { ThreadError } from "@hephaistos/contracts";

import { problem } from "../threads/Conversation.ts";
import { blenderProp, blenderVersion } from "./BlenderProp.ts";
import type { Input, Output } from "./Generate.ts";

const modelLimit = 32 * 1024 * 1024;
const previewPrefix = "data:image/png;base64,";
const previewLimit = Math.floor((160 * 1024 - previewPrefix.length) / 4) * 3;
const meshyModelVersion = "meshy-t2.5";
const meshyTextureVersion = "meshy-7";
const meshyApi = "https://api.meshy.ai/openapi/v2";
const meshyAssets = "https://assets.meshy.ai";
const meshyDeadline = 6 * 60_000;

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

function checkModelInput(input: Input, provider: string, signal?: AbortSignal) {
  if (signal?.aborted) throw problem(`${provider} generation was cancelled.`);
  if (input.kind !== "model") throw problem(`${provider} generates 3D models.`);
  if (input.reference) throw problem(`${provider} model generation requires a text prompt alone.`);
}

function validFbx(bytes: Buffer) {
  return (
    (bytes.length > 27 &&
      bytes.toString("latin1", 0, 23) === "Kaydara FBX Binary  \u0000\u001a\u0000") ||
    (bytes.toString("ascii", 0, 6) === "; FBX " &&
      bytes.subarray(0, 1024).includes("FBXHeaderExtension:"))
  );
}

function validGlb(bytes: Buffer) {
  return (
    bytes.length > 20 &&
    bytes.toString("ascii", 0, 4) === "glTF" &&
    bytes.readUInt32LE(4) === 2 &&
    bytes.readUInt32LE(8) === bytes.length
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

export async function blenderModel(input: Input, signal?: AbortSignal): Promise<Output> {
  checkModelInput(input, "Blender", signal);
  if (!Number.isInteger(input.seed) || input.seed < 1 || input.seed > 0x7fff_ffff) {
    throw problem("Blender needs a positive 31-bit seed.");
  }
  if (blenderBusy) throw problem("Blender is already generating a model.");
  const preset = presets.find((option) => option.pattern.test(input.prompt)) ?? crate;
  const color = colors.find((option) => option.pattern.test(input.prompt))?.id ?? "";
  const deadline = AbortSignal.timeout(45_000);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  blenderBusy = true;
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), "hephaistos-blender-"));
    await writeFile(join(directory, "prop.py"), blenderProp, { flag: "wx" });
    const code = await renderBlender(directory, preset.id, color, input.seed, stop);
    stop.throwIfAborted();
    if (code === 78) throw problem(`Blender ${blenderVersion} is required.`);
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
      model: `Blender ${blenderVersion} · ${preset.name} preset`,
      name: preset.name,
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

async function readMeshy(response: Response, maxBytes: number) {
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    throw problem(`Meshy returned HTTP ${response.status}.`);
  }
  if (Number(response.headers.get("content-length")) > maxBytes) {
    void response.body?.cancel().catch(() => undefined);
    throw problem("Meshy output exceeds the size limit.");
  }
  if (!response.body) throw problem("Meshy returned an empty response.");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxBytes) throw problem("Meshy output exceeds the size limit.");
    chunks.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength));
  }
  return Buffer.concat(chunks, size);
}

interface MeshyTask {
  readonly id?: unknown;
  readonly status?: unknown;
  readonly output?: {
    readonly model_urls?: { readonly fbx?: unknown; readonly glb?: unknown };
    readonly thumbnail_url?: unknown;
  };
}

const pending = (task: MeshyTask) => task.status === "PENDING" || task.status === "IN_PROGRESS";

function meshyDownloadUrl(value: unknown, extension: string) {
  const url = typeof value === "string" ? URL.parse(value) : null;
  if (
    url?.protocol !== "https:" ||
    url.origin !== meshyAssets ||
    url.username ||
    url.password ||
    url.hash ||
    !url.pathname.toLowerCase().endsWith(extension)
  ) {
    throw problem("Meshy returned an unsafe download URL.");
  }
  return url;
}

export async function meshyModel(key: string, input: Input, signal?: AbortSignal): Promise<Output> {
  checkModelInput(input, "Meshy", signal);
  if (!key)
    throw problem(
      "Add a Meshy API key in Settings → API keys or override it in Settings → Projects.",
    );
  if (!input.prompt.trim() || Array.from(input.prompt).length > 800) {
    throw problem("Meshy needs a model prompt of 1–800 characters.");
  }

  const deadline = AbortSignal.timeout(meshyDeadline);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const request = (url: string | URL, options?: RequestInit) =>
    fetch(url, {
      ...options,
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.any([stop, AbortSignal.timeout(30_000)]),
    });
  const authorization = { Authorization: `Bearer ${key}` };
  const readTask = async (result: Response): Promise<MeshyTask> => {
    const bytes = await readMeshy(result, 64 * 1024);
    const value: unknown = JSON.parse(bytes.toString("utf8"));
    if (typeof value !== "object" || value === null)
      throw problem("Meshy returned an invalid task.");
    return value;
  };

  try {
    let result = await request(`${meshyApi}/text-to-3d`, {
      method: "POST",
      headers: { ...authorization, "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: input.prompt,
        ai_model: meshyModelVersion,
        texture_model: meshyTextureVersion,
        should_texture: true,
        target_polycount: 4000,
        target_formats: ["fbx", "glb"],
        moderation: true,
      }),
    });
    let task = await readTask(result);
    if (typeof task.id !== "string" || !/^[\w-]{1,128}$/.test(task.id)) {
      throw problem("Meshy returned an invalid task identifier.");
    }
    const taskUrl = `${meshyApi}/tasks/${task.id}`;
    /* eslint-disable no-await-in-loop -- Each poll and interval depend on the preceding response. */
    while (pending(task)) {
      const retry = Number(result.headers.get("retry-after"));
      await delay((retry > 0 ? Math.min(60, Math.max(1, retry)) : 5) * 1000, undefined, {
        signal: stop,
      });
      result = await request(taskUrl, { headers: authorization });
      task = await readTask(result);
    }
    /* eslint-enable no-await-in-loop */
    if (task.status !== "SUCCEEDED") throw problem("Meshy could not generate the model.");
    const files = task.output?.model_urls;
    const format = files?.fbx ? "fbx" : "glb";
    const file = files?.[format];
    if (!file) throw problem("Meshy returned no FBX or GLB model.");
    const bytes = await readMeshy(await request(meshyDownloadUrl(file, "." + format)), modelLimit);
    if (!(format === "fbx" ? validFbx(bytes) : validGlb(bytes))) {
      throw problem("Meshy returned an invalid model file.");
    }
    stop.throwIfAborted();

    let preview = "";
    if (task.output?.thumbnail_url) {
      try {
        const url = meshyDownloadUrl(task.output.thumbnail_url, ".png");
        preview = previewData(await readMeshy(await request(url), previewLimit));
      } catch {
        // A missing thumbnail should not discard a valid, paid model.
      }
    }
    signal?.throwIfAborted();
    return {
      bytes,
      mime: format === "fbx" ? "model/fbx" : "model/gltf-binary",
      preview,
      model: `${meshyModelVersion} / ${meshyTextureVersion}`,
      name: input.prompt.replace(/\s+/g, " ").trim().slice(0, 90).toWellFormed().trimEnd(),
    };
  } catch (error) {
    if (signal?.aborted) throw problem("Meshy generation was cancelled.");
    if (deadline.aborted) throw problem("Meshy generation timed out.");
    if (error instanceof ThreadError) throw error;
    throw problem("Meshy could not complete the request.");
  }
}
