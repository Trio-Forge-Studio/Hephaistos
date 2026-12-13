import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractScript } from "./Script.ts";
import { expect, it } from "vitest";

import type { BlenderJob } from "./Script.ts";
import { blenderModel } from "./Models.ts";

const prompt = "A teal crystal cluster";
const input = { type: "preset", prompt, seed: 7 } satisfies BlenderJob;
const fbxBytes = Buffer.from("Kaydara FBX Binary  \u0000\u001a\u0000\x4c\x1d\u0000\u0000fixture");

it.runIf(process.env.HEPHAISTOS_TEST_BLENDER === "1")(
  "renders distinct seeded FBX props and small PNGs with the pinned local Blender",
  async () => {
    const first = await blenderModel(input);
    const next = await blenderModel({ ...input, seed: 91 });
    const barrel = await blenderModel({ ...input, prompt: "An amber stave barrel" });
    expect(first.name).toBe("Crystal cluster");
    expect(barrel.name).toBe("Stave barrel");
    for (const model of [first, next, barrel]) {
      expect(model.mime).toBe("model/fbx");
      expect(model.model).toContain("Blender 5.3.0");
      expect(model.bytes.length).toBeGreaterThan(1000);
      expect(model.bytes.subarray(0, 23).equals(fbxBytes.subarray(0, 23))).toBe(true);
      expect(model.preview).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
      expect(model.preview.length).toBeLessThan(80 * 1024);
      const render = Buffer.from(model.preview.slice("data:image/png;base64,".length), "base64");
      expect([render.readUInt32BE(16), render.readUInt32BE(20)]).toEqual([192, 192]);
    }
    expect(next.preview).not.toBe(first.preview);
    expect(barrel.preview).not.toBe(first.preview);
  },
  120_000,
);

it("extracts a single script and limits UTF-8 bytes", () => {
  expect(extractScript("```python\nimport math\n```")).toBe("import math");
  for (const bad of ["", "é".repeat(32769), "```py\nx=1\n```\n```py\nx=2\n```"])
    expect(() => extractScript(bad)).toThrow("one Python script");
});

const blender = it.runIf(process.env.HEPHAISTOS_TEST_BLENDER === "1");

blender(
  "rejects unsafe scripts before running any code",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "blender-guard-"));
    const file = JSON.stringify(join(dir, "probe.blend"));
    try {
      await Array.fromAsync(
        [
          ["import os", "Forbidden import: os"],
          ["open(" + file + ', "w")', "Forbidden name: open"],
          ["import bpy\nbpy.ops.wm.save_as_mainfile(filepath=" + file + ")", "Forbidden name:"],
          ["().__class__", "Forbidden name: __class__"],
          ["from bpy import app", "Forbidden name: app"],
          ["__builtins__", "Forbidden name: __builtins__"],
          ["match 1:\n    case int(__class__=x): pass", "Forbidden name: __class__"],
        ] as const,
        async ([source, reason]) => {
          await expect(blenderModel({ type: "script", seed: 7, script: source })).rejects.toThrow(
            reason,
          );
          expect(await readdir(dir)).toEqual([]);
        },
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  90000,
);

blender(
  "requires actual mesh faces and counts triangles after modifiers",
  async () => {
    const render = (script: string) =>
      blenderModel({ type: "script", seed: 7, script: "import bpy\n" + script });
    await expect(render("pass")).rejects.toThrow("at least one visible mesh");
    await expect(
      render(
        'bpy.ops.mesh.primitive_cube_add()\nbpy.context.object.modifiers.new("Dense","SUBSURF").levels=6',
      ),
    ).rejects.toThrow("20000");
    await expect(
      render(
        "import random\nbpy.ops.mesh.primitive_cube_add(size=random.uniform(1,divmod(5,2)[0]))",
      ),
    ).resolves.toMatchObject({
      mime: "model/fbx",
      preview: expect.stringMatching(/^data:image\/png/),
    });
  },
  90000,
);
