import { expect, it } from "vitest";
import { threadUsage, usageLabel } from "./threadUsage.ts";

it("separates cached and fresh input and counts only reported costs", () => {
  const usage = { input: 12, cached: 20, written: 5, output: 4 };
  const summary = threadUsage([
    { id: "1", kind: "assistant", text: "$200" },
    { id: "2", kind: "cost", text: "$0.2000" },
    { id: "3", kind: "usage", text: "Turn usage", usage: { ...usage, usd: 0.125 } },
    { id: "4", kind: "usage", text: "Turn usage", usage },
  ]);
  expect(summary).toEqual({
    input: 24,
    cached: 40,
    written: 10,
    output: 8,
    tokenTurns: 2,
    costTurns: 2,
    usd: 0.325,
  });
  expect(usageLabel(summary!)).toBe("82 tokens · $0.3250");
  expect(usageLabel(usage)).toBe("41 tokens");
});

it("distinguishes a reported zero from missing data and supports older threads", () => {
  expect(threadUsage([])).toBeUndefined();
  expect(threadUsage([{ id: "1", kind: "error", text: "No response" }])).toBeUndefined();
  const old = threadUsage([{ id: "1", kind: "cost", text: "$0.0000" }])!;
  expect(usageLabel(old, old.tokenTurns > 0)).toBe("$0.0000");
});
