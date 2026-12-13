import type { Conversation, Message } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it } from "vitest";
import { threadUsage, usageLabel, withThreadUsage } from "./threadUsage.ts";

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
  const unpriced = threadUsage([], { ...old, input: 1, tokenTurns: 1, costTurns: 0 });
  expect(unpriced?.usd).toBeUndefined();
  expect(unpriced?.input).toBe(1);
});

it("counts history and new turns once per subscription while text streams", async () => {
  const tokens = { input: 5, cached: 3, written: 2, output: 1 };
  const initial: Conversation = {
    activeToolIds: [],
    before: "1",
    earlierUsage: { ...tokens, tokenTurns: 1, costTurns: 0 },
    messages: [{ id: "1", kind: "cost", text: "$0.2500" }],
    running: true,
    permission: null,
  };
  const reply: Message = { id: "2", kind: "assistant", text: "Hi" };
  const messages = [...initial.messages, { ...reply, text: "Hi there" }];
  const finished: Conversation = {
    ...initial,
    running: false,
    messages: [
      ...messages,
      { id: "3", kind: "usage", text: "Turn usage", usage: tokens },
      { id: "4", kind: "usage", text: "Turn usage", usage: { ...tokens, usd: 0.125 } },
    ],
  };
  const stream = Stream.make(
    initial,
    { ...initial, messages: [...initial.messages, reply] },
    { ...initial, messages },
    finished,
  ).pipe(withThreadUsage, Stream.runCollect);
  const updates = await Effect.runPromise(stream);
  const summary = updates[0]?.usage;
  expect(summary).toEqual({ ...tokens, tokenTurns: 1, costTurns: 1, usd: 0.25 });
  expect(updates[1]?.usage).toBe(summary);
  expect(updates[2]).toEqual({ ...initial, messages, usage: summary });
  expect(updates[2]?.usage).toBe(summary);
  expect(updates[3]?.usage).toEqual({
    input: 15,
    cached: 9,
    written: 6,
    output: 3,
    tokenTurns: 3,
    costTurns: 2,
    usd: 0.375,
  });
  expect(await Effect.runPromise(stream)).toEqual(updates);
});
