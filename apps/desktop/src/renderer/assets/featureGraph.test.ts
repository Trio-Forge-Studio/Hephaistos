import { expect, it } from "vitest";
import { graphBounds, layoutFeatures, zoomAt } from "./featureGraph.ts";

it.each([
  [1, 1],
  [4, 2],
  [8, 5],
  [1, 512],
])("places %i groups of %i features inside the map", (groups, count) => {
  const features = Array.from({ length: groups * count }, (_, index) => ({
    id: "feature-" + index,
    name: "Feature " + index,
    description: "",
    group: "Group " + (index % groups),
  }));
  const { nodes, center, width, height } = layoutFeatures(features, "Game");
  const byId = new Map(nodes.map((node) => [node.id, node]));
  expect(byId.size).toBe(1 + groups + features.length);
  for (const feature of features) {
    const node = byId.get(feature.id);
    const category = byId.get(node?.parent ?? "");
    expect(category?.name).toBe(feature.group);
    expect(byId.get(category?.parent ?? "")?.name).toBe("Game");
  }
  for (const node of nodes) {
    expect(Math.abs(node.x - center.x)).toBeLessThan(width / 2);
    expect(Math.abs(node.y - center.y)).toBeLessThan(height / 2);
    expect(
      nodes.some((other) => other !== node && Math.hypot(node.x - other.x, node.y - other.y) < 48),
    ).toBe(false);
  }
});

it("fits an off-center graph with extra space below the nodes", () => {
  const bounds = graphBounds([
    { x: 120, y: -50 },
    { x: 20, y: -80 },
    { x: 60, y: -10 },
  ]);
  expect(bounds).toEqual({ width: 286, height: 180, center: { x: 70, y: -32 } });
});

it("keeps the feature under the pointer while zooming a panned graph", () => {
  const pointer = { x: 66, y: -41 };
  const camera = zoomAt({ x: 16, y: 9, scale: 0.5 }, pointer, 2);
  expect(camera.x + 100 * camera.scale).toBe(pointer.x);
  expect(camera.y - 100 * camera.scale).toBe(pointer.y);
});
