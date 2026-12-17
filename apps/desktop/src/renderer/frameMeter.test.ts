import { expect, test } from "vitest";
import { formatFrameStats, frameStats } from "./frameMeter.ts";

test("even frames at 120 Hz", () => {
  const stats = frameStats(Array.from({ length: 121 }, (_, i) => (i * 1000) / 120));
  expect(stats?.fps).toBeCloseTo(120);
  expect(stats?.average).toBeCloseTo(8.333);
  expect(stats?.worst).toBeCloseTo(8.333);
});

test("one long frame contributes to the mean and sets the maximum", () => {
  expect(frameStats([100, 110, 150, 160])).toEqual({ fps: 50, average: 20, worst: 40 });
});

test("a measurement needs at least two frames", () => {
  expect(frameStats([])).toBeUndefined();
  expect(frameStats([42])).toBeUndefined();
});

test("formats the rate and both frame times", () => {
  expect(formatFrameStats({ fps: 179.9, average: 5.56, worst: 11.11 })).toBe(
    "180 fps · 5.6 ms · max 11.1 ms",
  );
});
