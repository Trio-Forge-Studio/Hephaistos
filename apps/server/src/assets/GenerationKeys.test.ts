import { randomUUID } from "node:crypto";
import process from "node:process";
import { ProjectId, type GenerationKeyRequest } from "@hephaistos/contracts/ipc";
import { afterEach, expect, it, vi } from "vitest";
import { generate } from "./Providers.ts";
import { generationKey } from "./GenerationKeys.ts";

const send = vi.hoisted(() => vi.fn<(request: typeof GenerationKeyRequest.Type) => void>());
vi.mock("node:process", async () => ({
  default: Object.assign(new (await import("node:events")).EventEmitter(), {
    connected: true,
    send,
  }),
}));

const projectId = ProjectId.make(randomUUID());
const other = ProjectId.make(randomUUID());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  send.mockReset();
  expect(process.listenerCount("message")).toBe(0);
  expect(process.listenerCount("disconnect")).toBe(0);
});

function reply(index: number, result: unknown) {
  const request = send.mock.calls[index]![0];
  process.emit(
    "message",
    { type: "generation-key-result", nonce: request.nonce, result },
    undefined,
  );
}

it("matches private replies to simultaneous projects even in reverse order", async () => {
  const signal = new AbortController().signal;
  const first = generationKey(projectId, "openai", signal);
  const second = generationKey(other, "openai", signal);
  process.emit(
    "message",
    {
      type: "generation-key-result",
      nonce: randomUUID(),
      result: { ok: true, apiKey: "unrelated" },
    },
    undefined,
  );
  reply(1, { ok: true, apiKey: "second" });
  reply(0, { ok: true, apiKey: "first" });
  expect(await Promise.all([first, second])).toEqual(["first", "second"]);
});

it.each([
  ["openai", "thumbnail", "OPENAI_API_KEY"],
  ["elevenlabs", "music", "ELEVENLABS_API_KEY"],
  ["meshy", "model", "MESHY_API_KEY"],
] as const)(
  "uses only the selected project's saved %s credential",
  async (provider, kind, variable) => {
    vi.stubEnv(variable, "ignored");
    const fetch = vi.fn().mockResolvedValue(new Response("secret", { status: 401 }));
    vi.stubGlobal("fetch", fetch);
    const run = () =>
      generate(
        provider,
        { kind, projectId, seed: 123, prompt: "private prompt" },
        new AbortController().signal,
      );
    const missing = run();
    expect(send.mock.calls[0]![0]).toEqual({
      type: "generation-key",
      nonce: expect.any(String),
      projectId,
      provider,
    });
    reply(0, { ok: true, apiKey: null });
    await expect(missing).rejects.toThrow("Settings → API keys");
    expect(fetch).not.toHaveBeenCalled();
    const rejected = run();
    reply(1, { ok: true, apiKey: "saved-key" });
    await expect(rejected).rejects.not.toThrow(/secret|saved-key/);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]![1].headers).toMatchObject(
      provider === "elevenlabs"
        ? { "xi-api-key": "saved-key" }
        : { Authorization: "Bearer saved-key" },
    );
    expect(send).toHaveBeenCalledTimes(2);
  },
);

it("fails closed on decryption failure, cancellation and parent disconnect", async () => {
  const controller = new AbortController();
  const run = () => generationKey(projectId, "openai", controller.signal);
  const locked = run();
  reply(0, { ok: false });
  await expect(locked).rejects.toThrow("Could not read");
  const disconnected = run();
  process.emit("disconnect");
  await expect(disconnected).rejects.toThrow("Could not read");
  const cancelled = run();
  controller.abort();
  await expect(cancelled).rejects.toThrow("cancelled");
});
