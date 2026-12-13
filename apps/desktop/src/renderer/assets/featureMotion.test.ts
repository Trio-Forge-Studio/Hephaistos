import { afterEach, expect, it, vi } from "vitest";
import { layoutFeatures, type Point } from "./featureGraph.ts";
import { createFeatureMotion } from "./featureMotion.ts";

afterEach(() => {
  vi.useRealTimers();
});

function start(groups: number, count: number, links: { from: string; to: string }[] = []) {
  vi.useFakeTimers();
  const features = Array.from({ length: groups * count }, (_, index) => ({
    id: "feature-" + index,
    name: "Feature " + index,
    group: "Group " + (index % groups),
    description: "",
  }));
  const layout = layoutFeatures(features, "Game");
  let frame: ReadonlyMap<string, Point> = new Map();
  const motion = createFeatureMotion(
    layout.nodes,
    (points) => {
      frame = points;
    },
    links,
  );
  return {
    ...motion,
    ...layout,
    advance: (ms: number) => {
      vi.advanceTimersByTime(ms);
      return frame;
    },
  };
}

it("spreads labels inside the fitted map, then stops sending frames", () => {
  const { advance, nodes, width, height, center } = start(8, 5);
  const opening = advance(50);
  const settled = advance(2300);
  expect(opening.size).toBe(nodes.length);
  expect(settled).not.toEqual(opening);
  expect(advance(500)).toBe(settled);
  for (const point of settled.values()) {
    expect(Math.abs(point.x - center.x)).toBeLessThan(width / 2);
    expect(Math.abs(point.y - center.y)).toBeLessThan(height / 2);
    for (const other of settled.values()) {
      if (point === other) continue;
      expect(Math.hypot(point.x - other.x, point.y - other.y)).toBeGreaterThan(70);
    }
  }
});

it("pulls the group along with its dragged game and springs back on release", () => {
  const motion = start(1, 1);
  const resting = motion.advance(2400);
  const point = { x: -180, y: 30 };
  motion.drag(":game", point);
  const held = motion.advance(300);
  expect(held.get(":game")).toEqual(point);
  const group = ":group:Group 0";
  expect(held.get(group)?.x).toBeLessThan((resting.get(group)?.x ?? 0) - 25);
  motion.release();
  const released = motion.advance(35);
  expect(released.get(":game")?.x).toBeLessThan(0);
  const settled = motion.advance(2300);
  expect(settled.get(":game")?.x).toBeGreaterThan(point.x);
  expect(motion.advance(500)).toBe(settled);
});

it("disposes the simulation during a drag", () => {
  const motion = start(4, 2);
  motion.drag("feature-1", { x: 50, y: 10 });
  const held = motion.advance(100);
  expect(held.get("feature-1")).toEqual({ x: 50, y: 10 });
  motion.stop();
  expect(motion.advance(500)).toBe(held);
});

it("draws connected features closer across groups", () => {
  const from = "feature-0";
  const to = "feature-2";
  function distance(positions: ReadonlyMap<string, Point>) {
    const a = positions.get(from);
    const b = positions.get(to);
    if (!a || !b) throw new Error("Missing feature");
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  const separate = distance(start(4, 2).advance(2400));
  const linked = distance(start(4, 2, [{ from, to }]).advance(2400));
  expect(linked).toBeLessThan(separate);
});
