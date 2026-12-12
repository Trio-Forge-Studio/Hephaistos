import { it, expect, vi, onTestFinished } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, appendFileSync } from "node:fs";
import { collect, history } from "./Usage.ts";
import { readLimits } from "./Providers.ts";

const timestamp = "2026-03-01T12:15:00Z";
async function* lines(...events: unknown[]) {
  yield "broken";
  for (const event of events)
    yield JSON.stringify({ timestamp, ...(typeof event === "object" ? event : {}) });
}
const message = (id: string) => ({
  type: "assistant",
  message: {
    id,
    model: "claude-opus-5-5",
    content: "PRIVATE CONTENT",
    usage: {
      input_tokens: 10,
      output_tokens: 5,
      cache_read_input_tokens: 20,
      cache_creation_input_tokens: 3,
    },
  },
});
it("counts a Claude message once across content blocks and omits its contents", async () => {
  const rows = await collect(lines(message("a"), message("a"), message("b")), "claude");
  expect(rows).toEqual([
    {
      hour: Date.parse("2026-03-01T12:00:00Z"),
      model: "claude-opus-5-5",
      input: 20,
      output: 10,
      cached: 40,
      written: 6,
    },
  ]);
});
it("excludes cached Codex tokens from fresh input and ignores replayed totals", async () => {
  const usage = {
    type: "event_msg",
    payload: {
      type: "token_count",
      info: {
        last_token_usage: { input_tokens: 50, cached_input_tokens: 40, output_tokens: 5 },
        total_token_usage: { total_tokens: 55 },
      },
    },
  };
  const rows = await collect(
    lines({ type: "turn_context", payload: { model: "gpt-6.3-astra" } }, usage, usage),
    "codex",
  );
  expect(rows).toEqual([
    {
      hour: Date.parse("2026-03-01T12:00:00Z"),
      model: "gpt-6.3-astra",
      input: 10,
      output: 5,
      cached: 40,
      written: 0,
    },
  ]);
});
it("returns only usage aggregates, refreshes changed files and leaves unknown prices unset", async () => {
  const root = mkdtempSync(join(tmpdir(), "hp-usage-"));
  vi.stubEnv("CLAUDE_CONFIG_DIR", root);
  onTestFinished(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });
  const dir = join(root, "projects", "private-game");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "session.jsonl");
  const now = new Date().toISOString();
  writeFileSync(file, JSON.stringify({ ...message("one"), timestamp: now }) + "\n");
  const scan = history();
  const signal = new AbortController().signal;
  const first = await scan("claude", 7, signal);
  expect(first.rows[0]?.cost).toEqual({
    input: 40 / 1e6,
    cached: 4 / 1e6,
    written: 15 / 1e6,
    output: 100 / 1e6,
  });
  expect(JSON.stringify(first)).not.toMatch(/PRIVATE CONTENT|private-game|session.jsonl/);
  appendFileSync(
    file,
    JSON.stringify({
      timestamp: now,
      type: "assistant",
      message: { ...message("two").message, model: "unpriced" },
    }) + "\n",
  );
  const second = await scan("claude", 7, signal);
  expect(second.rows).toHaveLength(2);
  expect(second.rows[1]?.cost).toBeNull();
});
it("displays real reset windows and leaves unavailable limits empty", () => {
  expect(
    readLimits({
      rateLimits: {
        primary: null,
        secondary: { windowDurationMins: 10080, usedPercent: 36, resetsAt: 1000 },
      },
    }),
  ).toEqual([{ label: "Weekly", used: 36, reset: 1000000 }]);
  expect(readLimits(null)).toEqual([]);
});
