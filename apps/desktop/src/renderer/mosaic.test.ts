import { assert, it } from "@effect/vitest";
import {
  addPanel,
  geometry,
  mosaic,
  movePanel,
  panelIds,
  removePanel,
  replacePanel,
  resize,
  splitPanel,
} from "./mosaic.ts";

it("keeps the first chat full height beside two stacked threads", () => {
  const { panels } = geometry(mosaic(["a", "b", "c"]), 1010, 710);
  assert.deepStrictEqual(panels.get("a"), { left: 0, top: 0, width: 540, height: 710 });
  assert.deepStrictEqual(panels.get("b"), { left: 550, top: 0, width: 460, height: 350 });
  assert.deepStrictEqual(panels.get("c"), { left: 550, top: 360, width: 460, height: 350 });
});

it("adds threads without resetting an existing divider or moving its neighbors", () => {
  const pair = mosaic(["a", "b"]);
  const divider = geometry(pair, 1010, 710).dividers[0]!;
  const layout = resize(pair, divider, 610);
  const three = addPanel(layout, "c");
  const panels = geometry(three, 1010, 710).panels;
  assert.deepStrictEqual(panels.get("a"), { left: 0, top: 0, width: 610, height: 710 });
  assert.deepStrictEqual(panels.get("c"), { left: 620, top: 360, width: 390, height: 350 });
  const four = geometry(addPanel(three, "d"), 1010, 710).panels;
  assert.deepStrictEqual(four.get("b"), panels.get("b"));
  assert.deepStrictEqual(four.get("c"), panels.get("c"));
});

it("splits a draft next to an existing chat and keeps its position when the worktree opens", () => {
  const split = splitPanel(mosaic(["a", "b"]), "b", "draft", "y");
  const opened = replacePanel(split, "draft", "c");
  assert.deepStrictEqual(panelIds(opened), ["a", "b", "c"]);
  assert.deepStrictEqual(
    geometry(split, 810, 700).panels.get("draft"),
    geometry(opened, 810, 700).panels.get("c"),
  );
  const closed = removePanel(opened, "b");
  assert.deepStrictEqual(panelIds(closed), ["a", "c"]);
  assert.strictEqual(geometry(closed, 810, 700).panels.get("c")?.height, 700);
  assert.strictEqual(removePanel(closed, "a"), "c");
});

it("swaps a pair without moving their neighbor, then docks at a different edge", () => {
  const layout = mosaic(["a", "b", "c"]);
  const swapped = movePanel(layout, "c", "a", "swap");
  assert.deepStrictEqual(panelIds(swapped), ["c", "b", "a"]);
  const before = geometry(layout, 1010, 710).panels;
  const after = geometry(swapped, 1010, 710).panels;
  assert.deepStrictEqual(after.get("c"), before.get("a"));
  assert.deepStrictEqual(after.get("b"), before.get("b"));
  const docked = movePanel(swapped, "a", "c", "above");
  assert.deepStrictEqual(panelIds(docked), ["a", "c", "b"]);
  const positions = geometry(docked, 1010, 710).panels;
  assert.strictEqual(positions.get("a")?.top, 0);
  assert.strictEqual(positions.get("c")?.top, 360);
  assert.strictEqual(positions.get("b")?.height, 710);
});

it("retains the resized proportion when the window grows, and limits both panel sizes", () => {
  const layout = mosaic(["a", "b"]);
  const divider = geometry(layout, 1010, 600).dividers[0]!;
  const wider = resize(layout, divider, 650);
  assert.strictEqual(geometry(wider, 1210, 600).panels.get("a")?.width, 780);
  const left = resize(layout, divider, -100);
  const right = resize(layout, divider, 1500);
  assert.strictEqual(geometry(left, 1010, 600).panels.get("a")?.width, 300);
  assert.strictEqual(geometry(right, 1010, 600).panels.get("b")?.width, 300);
});

it("gives nested panels room to scroll instead of overlapping in a small window", () => {
  const layout = movePanel(mosaic(["a", "b", "c"]), "a", "b", "right");
  const { panels, size } = geometry(layout, 500, 300);
  assert.deepStrictEqual(size, { width: 610, height: 514 });
  assert.deepStrictEqual(panels.get("a"), { left: 310, top: 0, width: 300, height: 252 });
  assert.deepStrictEqual(panels.get("c"), { left: 0, top: 262, width: 610, height: 252 });
});
