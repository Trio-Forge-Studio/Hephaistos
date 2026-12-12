import { expect, it } from "vitest";
import { summarize } from "./usageSummary.ts";
const now = new Date(2026, 1, 15, 12);
const row = {
  hour: now.getTime(),
  session: 1,
  input: 3,
  output: 4,
  cached: 10,
  written: 2,
  model: "test",
  cost: { input: 0.125, cached: 0.125, written: 0, output: 0 },
};
it("separates provider sessions, merges model totals and reports unpriced tokens", () => {
  const data = summarize(
    [
      { provider: "codex", rows: [row, { ...row, hour: row.hour - 3600000 }], skipped: 0 },
      { provider: "claude", rows: [{ ...row, cost: null }], skipped: 0 },
    ],
    7,
    now,
  );
  expect(data.sessions).toBe(2);
  expect(data.all).toEqual({ cost: 0.5, tokens: 57, missing: 19 });
  expect(data.costs).toEqual({ Input: 0.25, "Cache read": 0.25, "Cache write": 0, Output: 0 });
  expect(data.modelProviders.get("test")).toBeNull();
  expect(data.models).toEqual([["test", data.all]]);
  expect(data.buckets).toHaveLength(7);
  expect(data.buckets.at(-1)?.all).toEqual(data.all);
});
it("fills unused hours with zero and excludes events outside the range", () => {
  const data = summarize(
    [{ provider: "codex", rows: [row, { ...row, hour: row.hour - 86400000 }], skipped: 0 }],
    1,
    now,
  );
  expect(data.buckets).toHaveLength(24);
  expect(data.buckets[0]?.all.tokens).toBe(0);
  expect(data.all.tokens).toBe(19);
});
it("groups repeated hours by local day and keeps models in first-seen order across providers", () => {
  const yesterday = { ...row, hour: new Date(2026, 1, 14, 23).getTime() };
  const today = { ...row, hour: new Date(2026, 1, 15, 0).getTime(), model: "another" };
  const data = summarize(
    [
      { provider: "codex", rows: [yesterday, today, { ...yesterday, session: 2 }], skipped: 0 },
      { provider: "claude", rows: [yesterday, { ...yesterday, cost: null }], skipped: 0 },
    ],
    7,
    now,
  );
  expect(data.sessions).toBe(3);
  expect(data.buckets.at(-2)?.codex).toEqual({ cost: 0.5, tokens: 38, missing: 0 });
  expect(data.buckets.at(-2)?.claude).toEqual({ cost: 0.25, tokens: 38, missing: 19 });
  expect(data.buckets.at(-1)?.all).toEqual({ cost: 0.25, tokens: 19, missing: 0 });
  expect(data.models).toEqual([
    ["test", { cost: 0.75, tokens: 76, missing: 19 }],
    ["another", { cost: 0.25, tokens: 19, missing: 0 }],
  ]);
  expect(data.modelProviders.get("test")).toBeNull();
  expect(data.modelProviders.get("another")).toBe("codex");
});
it("labels hourly and daily buckets in local time across midnight", () => {
  const midnight = new Date(2026, 1, 15, 0);
  const hour = Math.floor(midnight.getTime() / 3600000) * 3600000;
  const hours = summarize([], 1, midnight).buckets;
  const days = summarize([], 90, midnight).buckets;
  expect(hours.at(-1)?.label).toBe(
    new Date(hour).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }),
  );
  expect(days.at(-2)?.label).toBe(
    new Date(2026, 1, 14).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
  );
});
