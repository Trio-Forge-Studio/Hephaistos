import type { StoryNode } from "@hephaistos/contracts";
import { expect, it } from "vitest";
import { appendStoryComments, hits, pick } from "./storyScene.ts";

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

it("offers the visible layers at the pointer in front-to-back order", () => {
  const scene = [
    { ...panel, path: "CoreGui.RURStory.StoryTarget" },
    panel,
    button,
    { ...button, visible: false },
  ];
  expect(pick(scene, 30, 30)).toBe(button);
  expect(hits(scene, 30, 30)).toEqual([button, panel]);
  expect(pick(scene, 210, 30)).toBe(panel);
  expect(pick(scene, 450, 30)).toBeUndefined();
});

it("ignores clipped regions, rounded corners and areas outside rotated bounds", () => {
  expect(pick([{ ...button, clip: [50, 0, 50, 100] }], 35, 20)).toBeUndefined();
  expect(pick([{ ...button, corner: 12 }], 11, 11)).toBeUndefined();
  expect(pick([{ ...button, rotation: 90 }], 11, 30)).toBeUndefined();
  expect(pick([{ ...button, rotation: 90 }], 70, 80)?.id).toBe(2);
});

it("keeps the existing draft and the original selection, device and controls of each note", () => {
  const selection = {
    id: "first",
    x: 30,
    y: 30,
    layers: [button, panel],
    target: {
      ...button,
      path: "CoreGui.RURStory.StoryTarget.Counter.Panel.Press",
      props: { text: "Add" },
    },
  };
  const first = {
    selection,
    viewport: { width: 960, height: 540 },
    controls: [{ path: ["Settings", "Double"], value: true }],
    message: "Use a shorter label.",
  };
  const second = {
    selection: { ...selection, id: "second", target: panel },
    viewport: { width: 390, height: 844 },
    controls: [],
    message: "Fit the phone.",
  };
  const body = appendStoryComments("My draft", "tests/hud.story.luau", [first, second]);
  expect(body).toBe(
    [
      "My draft",
      "Story tests/hud.story.luau",
      'Counter.Panel.Press (TextButton) at [10, 10, 120, 40] in 960×540\nText "Add"\nSettings.Double = true\nUse a shorter label.',
      "Counter.Panel (Frame) at [0, 0, 400, 200] in 390×844\nFit the phone.",
    ].join("\n\n"),
  );
  expect(appendStoryComments(undefined, "hud.story.luau", [first])).toMatch(/^Story hud/);
});
