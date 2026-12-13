import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { ProjectId } from "@hephaistos/contracts";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { decodePng, encodePng } from "./ImagePng.ts";
import { generate } from "./Providers.ts";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawn,
}));

const input = {
  projectId: ProjectId.make(crypto.randomUUID()),
  kind: "thumbnail",
  prompt: "Rose garden",
  seed: 1,
} as const;
const png = encodePng({
  width: 32,
  height: 24,
  pixels: Uint8Array.from({ length: 32 * 24 * 4 }, (_, i) => Math.floor(i / 128)),
});
const generated = {
  type: "imageGeneration",
  id: "call_1",
  status: "completed",
  result: png.toString("base64"),
};
const complete = (item: unknown, threadId = "thread") => ({
  method: "item/completed",
  params: { threadId, turnId: "turn", item },
});
const signal = new AbortController().signal;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  spawn.mockReset();
});

function server(
  options: { account?: string; events?: unknown[]; active?: boolean; home?: string } = {},
) {
  vi.stubEnv("OPENAI_API_KEY", "fixture-key");
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  const stdout = new PassThrough();
  const stdin = new PassThrough();
  const child = new EventEmitter();
  const kill = vi.fn(() => child.emit("close"));
  spawn.mockReturnValue(Object.assign(child, { stdin, stdout, kill }));
  const requests: { method: string; params: unknown }[] = [];
  const responses: Record<string, unknown> = {
    initialize: { codexHome: options.home ?? tmpdir() },
    "account/read": {
      account: options.account === "none" ? null : { type: options.account ?? "chatgpt" },
    },
    "config/read": { config: { mcp_servers: { external: {} } } },
    "thread/start": {
      thread: { id: "thread", ephemeral: true },
      modelProvider: "openai",
      approvalPolicy: "never",
      sandbox: { type: "readOnly" },
    },
    "mcpServerStatus/list": { data: [{ runtimeStatus: options.active ? "ready" : "disabled" }] },
    "turn/start": { turn: { id: "turn" } },
  };
  stdin.on("data", (chunk: Buffer) => {
    const message = JSON.parse(chunk.toString());
    requests.push(message);
    if (message.method === "initialized") return;
    stdout.write(JSON.stringify({ id: message.id, result: responses[message.method] }) + "\n");
    if (message.method === "turn/start") {
      for (const event of options.events ?? [complete(generated)])
        stdout.write(JSON.stringify(event) + "\n");
      stdout.end(
        JSON.stringify({
          method: "turn/completed",
          params: { threadId: "thread", turn: { id: "turn" } },
        }) + "\n",
      );
    }
  });
  return { requests, fetchMock, kill };
}

it("runs one isolated ChatGPT image turn, passes the selected PNG and center crops to 16:9", async () => {
  const { requests, kill, fetchMock } = server({
    events: [complete({ ...generated, status: "failed" }, "other"), complete(generated)],
  });
  const result = await generate(
    "chatgpt",
    { ...input, reference: { ...input, bytes: png, mime: "image/png" } },
    signal,
  );
  expect(spawn.mock.calls[0]![2].env).not.toHaveProperty("OPENAI_API_KEY");
  expect(requests.find((r) => r.method === "thread/start")?.params).toMatchObject({
    ephemeral: true,
    sandbox: "read-only",
    config: { "mcp_servers.external.enabled": false },
  });
  expect(requests.at(-1)?.params).toMatchObject({
    threadId: "thread",
    input: [
      { type: "text", text: expect.stringContaining(input.prompt) },
      { type: "image", url: "data:image/png;base64," + generated.result },
    ],
  });
  expect(result.model).toBe("codex-image-generation");
  const image = decodePng(result.bytes);
  expect(image).toMatchObject({ width: 32, height: 18 });
  expect(image?.pixels[0]).toBe(3);
  expect(result.preview).toMatch(/^data:image\/png;base64,/);
  expect(kill).toHaveBeenCalledOnce();
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each(["apiKey", "none", "amazonBedrock"])(
  "rejects %s before sending the prompt even with OPENAI_API_KEY present",
  async (account) => {
    const { requests, fetchMock, kill } = server({ account });
    await expect(generate("chatgpt", input, signal)).rejects.toMatchObject({
      reason: expect.stringContaining("Sign in to Codex with ChatGPT"),
    });
    expect(requests.at(-1)?.method).toBe("account/read");
    expect(JSON.stringify(requests)).not.toContain(input.prompt);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(kill).toHaveBeenCalledOnce();
  },
);

it("refuses to submit an image brief while another tool server is active", async () => {
  const { requests } = server({ active: true });
  await expect(generate("chatgpt", input, signal)).rejects.toMatchObject({
    reason: expect.stringContaining("other tools"),
  });
  expect(requests.at(-1)?.method).toBe("mcpServerStatus/list");
});

it("accepts only the PNG from this Codex thread and image call for file-backed results", async () => {
  const home = await mkdtemp(join(tmpdir(), "image-fixture-"));
  onTestFinished(() => rm(home, { recursive: true, force: true }));
  const dir = join(home, "generated_images", "thread");
  await mkdir(dir, { recursive: true });
  const savedPath = join(dir, "call_1.png");
  await writeFile(savedPath, png);
  const file = { ...generated, result: undefined, fileId: "file", savedPath };
  server({ home, events: [complete(file)] });
  const icon = await generate("chatgpt", { ...input, kind: "icon" }, signal);
  expect(decodePng(icon.bytes)).toMatchObject({ width: 24, height: 24 });
  server({ home, events: [complete({ ...file, id: "call_2" })] });
  await expect(generate("chatgpt", input, signal)).rejects.toMatchObject({
    reason: expect.stringContaining("readable PNG"),
  });
});

it.each([
  {
    events: [complete({ type: "agentMessage", text: "private diagnostic" })],
    reason: "could not generate",
  },
  { events: [complete({ ...generated, result: "invalid" })], reason: "supported PNG" },
  {
    events: [complete({ ...generated, status: "failed", failure: { type: "usageLimitExceeded" } })],
    reason: "image limit",
  },
  { events: [{ method: "account/updated", params: { authMode: "apikey" } }], reason: "Sign in" },
  {
    events: [{ method: "item/commandExecution/requestApproval", id: 12 }],
    reason: "unexpected tool",
  },
])("fails without API billing on $reason", async ({ events, reason }) => {
  const { fetchMock } = server({ events });
  await expect(generate("chatgpt", input, signal)).rejects.toMatchObject({
    reason: expect.stringContaining(reason),
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

it("rejects invalid references, non-image requests and cancelled jobs before spawning Codex", async () => {
  await expect(
    generate(
      "chatgpt",
      { ...input, reference: { ...input, mime: "image/png", bytes: Buffer.from("invalid") } },
      signal,
    ),
  ).rejects.toMatchObject({ reason: expect.stringContaining("reference") });
  await expect(generate("chatgpt", { ...input, kind: "music" }, signal)).rejects.toMatchObject({
    reason: expect.stringContaining("supports"),
  });
  await expect(generate("chatgpt", input, AbortSignal.abort())).rejects.toMatchObject({
    reason: expect.stringContaining("cancelled"),
  });
  expect(spawn).not.toHaveBeenCalled();
});
