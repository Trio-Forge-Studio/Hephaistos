import { spawn } from "node:child_process";
import { lstat, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createInterface } from "node:readline";
import { ThreadError } from "@rofoundry/contracts";
import * as Schema from "effect/Schema";
import { binary, environment } from "../agents/Binaries.ts";
import { RuntimeError } from "../toolchain/Runtime.ts";
import { problem } from "../threads/Conversation.ts";
import { maxImageBytes } from "./ImagePng.ts";

const object = Schema.Record(Schema.String, Schema.Unknown);
const isObject = Schema.is(object);
const record = (value: unknown) => (isObject(value) ? value : {});
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(object));
const signIn =
  "Sign in to Codex with ChatGPT in Settings → Providers → Codex. Your API key won't be used.";
const unavailable = "Codex could not generate an image. Check your ChatGPT access and plan limits.";
const args = [
  "app-server",
  "--stdio",
  "--enable",
  "image_generation",
  "--enable",
  "skip_host_skill_discovery",
  "-c",
  'model_provider="openai"',
  "-c",
  'web_search="disabled"',
  "-c",
  "include_environment_context=false",
  "-c",
  "agents.max_depth=0",
  ...[
    "hooks",
    "apps",
    "plugins",
    "shell_tool",
    "view_image",
    "browser_use",
    "computer_use",
    "multi_agent",
    "multi_agent_v2",
    "goals",
    "request_permissions_tool",
  ].flatMap((feature) => ["--disable", feature]),
];

async function imageBytes(
  home: string,
  thread: string,
  item: Record<string, unknown>,
  signal: AbortSignal,
) {
  if (
    typeof item.result === "string" &&
    item.result.length &&
    item.result.length <= 4 * Math.ceil(maxImageBytes / 3)
  )
    return Buffer.from(item.result, "base64");
  // Codex can send a file ID instead of inline data. Only accept this call's own artifact.
  if (typeof item.savedPath === "string" && typeof item.id === "string" && item.id) {
    const folder = join(home, "generated_images");
    const dir = join(folder, thread);
    const path = join(dir, item.id.replace(/[^a-zA-Z0-9_-]/gu, "_") + ".png");
    if (
      relative(path, item.savedPath) === "" &&
      (await lstat(folder)).isDirectory() &&
      (await lstat(dir)).isDirectory()
    ) {
      const file = await lstat(path);
      if (file.isFile() && file.size <= maxImageBytes) return readFile(path, { signal });
    }
  }
  throw problem("Codex did not return a readable PNG within 32 MiB.");
}

async function generate(
  cwd: string,
  prompt: string,
  reference: Buffer | undefined,
  signal: AbortSignal,
) {
  const env = environment("codex");
  delete env.OPENAI_API_KEY;
  const child = spawn(await binary("codex", signal), args, {
    cwd,
    env,
    windowsHide: true,
    signal,
    stdio: ["pipe", "pipe", "ignore"],
  });
  const lines = createInterface({ input: child.stdout });
  child.on("error", () => lines.close());
  child.stdin.on("error", () => lines.close());
  const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
  const stream = lines[Symbol.asyncIterator]();
  function send(message: unknown) {
    signal.throwIfAborted();
    child.stdin.write(JSON.stringify(message) + "\n");
  }
  async function next() {
    const line = await stream.next();
    signal.throwIfAborted();
    if (line.done) return { done: true, value: undefined } as const;
    const message = decode(line.value);
    if (message.method && message.id !== undefined)
      throw problem("Codex requested an unexpected tool or approval.");
    if (message.method === "account/updated" && record(message.params).authMode !== "chatgpt")
      throw problem(signIn);
    return { done: false, value: message } as const;
  }
  const messages = { [Symbol.asyncIterator]: () => ({ next }) };
  let sequence = 0;
  async function request(method: string, params: unknown) {
    const id = ++sequence;
    send({ id, method, params });
    for await (const message of messages) {
      if (message.id !== id) continue;
      if (message.error) throw problem(method === "account/read" ? signIn : unavailable);
      return record(message.result);
    }
    throw problem(unavailable);
  }
  try {
    const { codexHome } = await request("initialize", {
      clientInfo: { name: "rofoundry", title: "Rofoundry", version: "0.0.0" },
    });
    send({ method: "initialized" });
    const { account } = await request("account/read", { refreshToken: false });
    if (record(account).type !== "chatgpt") throw problem(signIn);
    const { config } = await request("config/read", { cwd });
    const servers = Object.keys(record(record(config).mcp_servers));
    const session = await request("thread/start", {
      cwd,
      ephemeral: true,
      modelProvider: "openai",
      approvalPolicy: "never",
      sandbox: "read-only",
      config: Object.fromEntries(
        servers.map((name) => ["mcp_servers." + name + ".enabled", false]),
      ),
      baseInstructions:
        "Generate exactly one PNG with the built-in image generation tool. Use only the supplied art brief and any attached image. Never read files, run commands, or invoke other tools. Stop after the first image.",
    });
    const thread = record(session.thread);
    const threadId = thread.id;
    if (
      typeof codexHome !== "string" ||
      typeof threadId !== "string" ||
      !/^[a-zA-Z0-9_-]+$/u.test(threadId) ||
      thread.ephemeral !== true ||
      session.modelProvider !== "openai" ||
      session.approvalPolicy !== "never" ||
      record(session.sandbox).type !== "readOnly"
    )
      throw problem("Codex could not isolate the image session.");
    const status = await request("mcpServerStatus/list", { threadId });
    if (
      !Array.isArray(status.data) ||
      status.nextCursor ||
      status.data.some((item) => record(item).runtimeStatus !== "disabled")
    )
      throw problem("Codex could not isolate the image session from other tools.");
    const input = [
      { type: "text", text: prompt, text_elements: [] },
      ...(reference
        ? [{ type: "image", url: "data:image/png;base64," + reference.toString("base64") }]
        : []),
    ];
    const { turn } = await request("turn/start", { threadId, input, serviceTier: null });
    const turnId = record(turn).id;
    if (typeof turnId !== "string" || !turnId) throw problem(unavailable);
    for await (const { method, params } of messages) {
      const p = record(params);
      if (p.threadId !== threadId) continue;
      if (method === "turn/completed" && record(p.turn).id === turnId) throw problem(unavailable);
      if (method !== "item/completed" || p.turnId !== turnId) continue;
      const item = record(p.item);
      if (item.type !== "imageGeneration") continue;
      if (record(item.failure).type === "usageLimitExceeded")
        throw problem("Your ChatGPT image limit has been reached. Try again after it resets.");
      if (item.status !== "completed") throw problem(unavailable);
      return { codexHome, threadId, item };
    }
    throw problem(unavailable);
  } finally {
    lines.close();
    child.stdin.end();
    child.kill();
    await closed;
  }
}

export async function codexImage(
  prompt: string,
  reference: Buffer | undefined,
  signal: AbortSignal,
) {
  const deadline = AbortSignal.timeout(240_000);
  const cwd = await mkdtemp(join(tmpdir(), "rofoundry-image-"));
  try {
    const lifetime = AbortSignal.any([signal, deadline]);
    const { codexHome, threadId, item } = await generate(cwd, prompt, reference, lifetime);
    return await imageBytes(codexHome, threadId, item, lifetime);
  } catch (error) {
    if (signal.aborted) throw problem("Image generation was cancelled.");
    if (deadline.aborted) throw problem("ChatGPT image generation timed out.");
    if (error instanceof RuntimeError) throw problem(error.message);
    if (error instanceof ThreadError) throw error;
    throw problem(unavailable);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
