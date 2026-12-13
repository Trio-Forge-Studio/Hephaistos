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
