import { expect, it } from "vitest";
import { curve } from "./curve.ts";

it("keeps the curve flat through empty periods and hits the measured peak", () => {
  expect(curve([0, 0, 9, 0, 0], 3)).toBe(
    "M0 0 C1 0 2 0 3 0 C4 0 5 9 6 9 C7 9 8 0 9 0 C10 0 11 0 12 0",
  );
});

it("keeps both Bézier handles inside each interval even with a steep change in usage", () => {
  const values = [0, 1, 100, 98, 1, 0];
  const segments = curve(values, 3).split(" C").slice(1);
  expect(segments).toHaveLength(values.length - 1);
  for (const [i, s] of segments.entries()) {
    const points = s.split(" ").map(Number);
    const bounds = values.slice(i, i + 2);
    for (const y of [points[1], points[3]]) {
      expect(y).toBeGreaterThanOrEqual(Math.min(...bounds));
      expect(y).toBeLessThanOrEqual(Math.max(...bounds));
    }
    expect(points[5]).toBe(values[i + 1]);
  }
});
