import type { StoryNode } from "@hephaistos/contracts";
import { expect, it } from "vitest";
import { createScene, hits, pick } from "./storyScene.ts";

const panel: StoryNode = {
  id: 1,
  name: "Panel",
  class: "Frame",
  path: "Counter.Panel",
  rect: [0, 0, 400, 200],
  visible: true,
  rotation: 0,
};
const button: StoryNode = {
  ...panel,
  id: 2,
  name: "Press",
  class: "TextButton",
  path: "Counter.Panel.Press",
  rect: [10, 10, 120, 40],
};

it("selects the front element, follows scene changes and forgets removed nodes", () => {
  const scene = createScene({ nodes: [button, panel], removed: [], layers: [{ draw: [1, 2] }] });
  expect(pick(scene.initial, 30, 30)).toBe(button);
  expect(hits(scene.initial, 30, 30)).toEqual([button, panel]);
  const moved = scene.apply({ nodes: [{ ...button, rect: [200, 10, 120, 40] }], removed: [] });
  expect(pick(moved, 30, 30)).toBe(panel);
  expect(pick(moved, 210, 30)?.name).toBe("Press");
  expect(pick(scene.initial, 30, 30)).toBe(button);
  expect(pick(scene.apply({ nodes: [], removed: [2] }), 210, 30)).toBe(panel);
});

it("ignores clipped regions, rounded corners and areas outside rotated bounds", () => {
  expect(pick([{ ...button, clip: [50, 0, 50, 100] }], 35, 20)).toBeUndefined();
  expect(pick([{ ...button, corner: 12 }], 11, 11)).toBeUndefined();
  expect(pick([{ ...button, rotation: 90 }], 11, 30)).toBeUndefined();
  expect(pick([{ ...button, rotation: 90 }], 70, 80)?.id).toBe(2);
});
