import { expect, it } from "vitest";

import type { Input } from "./Generate.ts";
import { blenderModel } from "./Models.ts";

const prompt = "A teal crystal cluster";
const input = { kind: "model", prompt, seed: 7 } satisfies Input;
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
