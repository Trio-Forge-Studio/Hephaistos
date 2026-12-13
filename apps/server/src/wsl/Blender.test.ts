import * as Effect from "effect/Effect";
import { providers } from "../agents/Adapters.ts";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectId, ThreadError } from "@hephaistos/contracts";
import * as Schema from "effect/Schema";
import { expect, it, vi } from "vitest";
import { blenderModel } from "../assets/Models.ts";
import { generate } from "../assets/Providers.ts";
import { host, HostRequest } from "./Channel.ts";
import { WslError } from "./Setup.ts";
import { windowsHost } from "./WindowsHost.ts";

vi.mock(import("./Channel.ts"), async (original) => ({
  ...(await original()),
  inLinuxEngine: true,
  host: vi.fn(),
}));
vi.mock("../assets/Models.ts", () => ({ blenderModel: vi.fn() }));

const request = { type: "preset", prompt: "teal crystals", seed: 7 };
const input = { ...request, kind: "model", projectId: ProjectId.make(randomUUID()) } as const;
const output = {
  bytes: Buffer.from([0, 128, 255]),
  mime: "model/fbx",
  model: "Blender",
  name: "Crystal cluster",
  preview: "data:image/png;base64,AA==",
} as const;

it("accepts only validated preset and script jobs for a Windows render without a Studio session", async () => {
  const home = await mkdtemp(join(tmpdir(), "hephaistos-host-"));
  try {
    const windows = await windowsHost(home, home, home);
    const render = (arg: unknown) =>
      windows.handle(
        HostRequest.make({
          type: "host",
          id: randomUUID(),
          method: "blender",
          args: [arg],
        }),
      );
    await expect(render({ ...request, seed: "7" })).rejects.toThrow(Schema.SchemaError);
    await expect(render({ ...request, path: "other.py" })).rejects.toThrow(Schema.SchemaError);
    const script = { type: "script", script: "import bpy", seed: 5 };
    await Promise.all(
      [
        { ...script, seed: 0 },
        { ...script, script: "a".repeat(65537) },
        { ...script, prompt: "bad" },
        { ...request, script: "bad" },
      ].map((bad) => expect(render(bad)).rejects.toThrow(Schema.SchemaError)),
    );
    vi.mocked(blenderModel).mockResolvedValueOnce(output).mockResolvedValueOnce(output);
    await expect(render(script)).resolves.toEqual({ ...output, bytes: "AID/" });
    expect(blenderModel).toHaveBeenCalledWith(script, expect.any(AbortSignal));
    await expect(render(request)).resolves.toEqual({ ...output, bytes: "AID/" });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it("sends only the preset job and recovers the binary model", async () => {
  vi.mocked(host).mockImplementationOnce(async (schema, method, args) => {
    expect(method).toBe("blender");
    expect(args).toEqual([request]);
    return Schema.decodeSync(schema)({ ...output, bytes: "AID/" });
  });
  await expect(generate("blender", input, new AbortController().signal)).resolves.toEqual(output);
});

it("keeps cancelled requests and unsupported references off the Windows channel", async () => {
  vi.mocked(host).mockClear();
  await expect(generate("blender", input, AbortSignal.abort())).rejects.toThrow(
    "Blender generation was cancelled.",
  );
  const reference = { ...request, bytes: output.bytes, mime: output.mime };
  await expect(
    generate("blender", { ...input, reference }, new AbortController().signal),
  ).rejects.toThrow("Blender model generation requires a text prompt alone.");
  expect(host).not.toHaveBeenCalled();
});

it("preserves the Windows installation advice as a thread error", async () => {
  const message = "Install Blender 5.3.0 and add blender to PATH.";
  vi.mocked(host).mockRejectedValueOnce(new WslError({ message }));
  await expect(generate("blender", input, new AbortController().signal)).rejects.toEqual(
    new ThreadError({ reason: message }),
  );
});

it("discards a Windows render if the caller cancelled while waiting", async () => {
  const controller = new AbortController();
  vi.mocked(host).mockResolvedValueOnce({ ...output, bytes: "AID/" });
  const result = generate("blender", input, controller.signal);
  controller.abort();
  await expect(result).rejects.toThrow("Blender generation was cancelled.");
});

const choice = { provider: "codex", model: "custom", effort: "high" } as const;
const requestAI = { ...input, agent: { cwd: "home", model: choice } };

it("repairs once on Linux and sends only the script job to Windows", async () => {
  const write = vi
    .spyOn(providers.codex, "generateText")
    .mockReturnValueOnce(Effect.succeed("bad"))
    .mockReturnValueOnce(Effect.succeed("import bpy"));
  vi.mocked(host)
    .mockRejectedValueOnce(new WslError({ message: "Blender script: SyntaxError" }))
    .mockResolvedValueOnce({ ...output, bytes: "AID/" });
  try {
    expect(await generate("agent", requestAI, new AbortController().signal)).toMatchObject({
      model: "Blender · codex/custom",
    });
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1]![1]).toMatchObject({ model: "custom", effort: "high" });
    expect(JSON.parse(write.mock.calls[1]![1].input)).toEqual({
      prompt: input.prompt,
      seed: 7,
      previous: "bad",
      error: "Blender script: SyntaxError",
    });
    expect(vi.mocked(host).mock.calls.at(-1)?.[2]).toEqual([
      { type: "script", script: "import bpy", seed: 7 },
    ]);
  } finally {
    write.mockRestore();
  }
});

it("stops after two script failures and never retries a host failure or cancellation", async () => {
  const write = vi.spyOn(providers.codex, "generateText").mockReturnValue(Effect.succeed(""));
  const controller = new AbortController();
  const run = () => generate("agent", requestAI, controller.signal);
  try {
    await expect(run()).rejects.toThrow("two attempts");
    expect(write).toHaveBeenCalledTimes(2);
    write.mockReturnValue(Effect.succeed("pass"));
    vi.mocked(host).mockRejectedValueOnce(new WslError({ message: "Blender is busy" }));
    await expect(run()).rejects.toThrow("Blender is busy");
    expect(write).toHaveBeenCalledTimes(3);
    write.mockReturnValue(Effect.never);
    const pending = run();
    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(write).toHaveBeenCalledTimes(4);
  } finally {
    write.mockRestore();
  }
});
