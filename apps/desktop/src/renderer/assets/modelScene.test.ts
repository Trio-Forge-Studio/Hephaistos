import {
  Box3,
  BoxGeometry,
  Color,
  Group,
  LoadingManager,
  Mesh,
  MeshPhongMaterial,
  Vector3,
} from "three";
import { expect, it } from "vitest";
import { frameModel, parseModel } from "./modelScene.ts";

it("centers transformed parts and fits their full rotation inside the camera", () => {
  const model = new Group();
  model.position.set(13, -5, 6);
  model.scale.setScalar(100);
  const a = new Mesh(new BoxGeometry(2, 1, 3));
  a.position.x = -4;
  const b = new Mesh(new BoxGeometry(1, 4, 1));
  b.position.set(2, 1, 0);
  model.add(a, b);
  const { root, triangles, floor } = frameModel(model, "meshy");
  const bounds = new Box3().setFromObject(root, true);
  expect(triangles).toBe(24);
  expect(bounds.getCenter(new Vector3()).length()).toBeCloseTo(0);
  expect(bounds.min.y).toBeCloseTo(floor);
  for (const mesh of [a, b]) {
    const positions = mesh.geometry.getAttribute("position");
    for (let i = 0; i < positions.count; i++) {
      const point = new Vector3().fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
      expect(point.length()).toBeLessThanOrEqual(1.000001);
    }
  }
});

it("rejects empty or degenerate scenes before creating a graphics context", () => {
  expect(() => frameModel(new Group(), "meshy")).toThrow("Missing model geometry");
  const model = new Group();
  model.add(new Mesh(new BoxGeometry(0, 0, 0)));
  expect(() => frameModel(model, "meshy")).toThrow("Missing model geometry");
});

it("reads the embedded geometry in a binary glTF asset", async () => {
  const doc = JSON.stringify({
    asset: { version: "2.0" },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: "VEC3",
        min: [0, 0, 0],
        max: [1, 1, 0],
      },
    ],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36 }],
  });
  const json = new TextEncoder().encode(doc.padEnd(Math.ceil(doc.length / 4) * 4));
  const coords = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const header = new Uint32Array([
    0x46546c67,
    2,
    28 + json.length + coords.byteLength,
    json.length,
    0x4e4f534a,
  ]);
  const chunk = new Uint32Array([coords.byteLength, 0x004e4942]);
  const bytes = await new Blob([header, json, chunk, coords]).arrayBuffer();
  const model = await parseModel("model/gltf-binary", bytes, new LoadingManager());
  expect(frameModel(model, "meshy").triangles).toBe(1);
});

it("restores Blender's linear FBX colors just once for shared materials", () => {
  const basalt = new Color("#3e5061");
  const material = new MeshPhongMaterial({ color: basalt.clone().convertSRGBToLinear() });
  const group = new Group();
  group.add(new Mesh(new BoxGeometry(), material), new Mesh(new BoxGeometry(), material));
  frameModel(group, "blender");
  expect(material.color.getHexString()).toBe("3e5061");
});
