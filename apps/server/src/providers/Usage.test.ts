import { it, expect, vi, onTestFinished } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, appendFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { collect, history } from "./Usage.ts";
import { readLimits } from "./Providers.ts";

vi.mock(import("node:fs/promises"), async (original) => {
  const fs = await original();
  return { ...fs, open: vi.fn(fs.open) };
});

const timestamp = "2026-03-01T12:15:00Z";
const line = (event: object) => JSON.stringify({ timestamp, ...event });
async function* chunks(text: string, width: number) {
  const bytes = Buffer.from(text);
  for (let i = 0; i < bytes.length; i += width) yield bytes.subarray(i, i + width);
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
  const text = [message("a"), message("a"), message("b")].map(line).join("\n");
  const rows = await collect(chunks(text, 128), "claude");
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
it.each(["\r\n", "\r", "\u2028", "\u2029"])(
  "preserves split UTF-8 IDs and skips malformed records separated by %j",
  async (separator) => {
    const text = [
      line(message("🌒")),
      '{"type":"assistant","usage":',
      line(message("🌒")),
      line(message("🌔")),
    ].join(separator);
    expect(await collect(chunks(text, 1), "claude")).toMatchObject([
      { model: "claude-opus-5-5", input: 20, output: 10 },
    ]);
  },
);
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
  const context = { type: "turn_context", payload: { model: "gpt-6.3-astra" } };
  const text = [context, usage, usage].map(line).join("\r\n");
  const rows = await collect(chunks(text, 5), "codex");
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
function projects() {
  const root = mkdtempSync(join(tmpdir(), "hp-usage-"));
  vi.stubEnv("CLAUDE_CONFIG_DIR", root);
  onTestFinished(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });
  return join(root, "projects");
}
it("counts the first Claude usage when a UTF-8 message ID spans file reads", async () => {
  const dir = projects();
  mkdirSync(dir);
  const event = { ...message("🌒"), timestamp: new Date().toISOString() };
  const first = JSON.stringify(event);
  const padding = " ".repeat(256 * 1024 - first.indexOf("🌒") - 2);
  event.message.usage.input_tokens = 30;
  writeFileSync(join(dir, "session.jsonl"), padding + first + "\n" + JSON.stringify(event));
  const report = await history()("claude", 7, new AbortController().signal);
  expect(report).toMatchObject({ skipped: 0, rows: [{ input: 10, output: 5 }] });
});
it("keeps sessions in folder order across batches and cache hits", async () => {
  const root = projects();
  const now = new Date().toISOString();
  const expected = Array.from({ length: 19 }, (_, i) => ({ session: i + 1, model: `model-${i}` }));
  for (const { session, model } of expected.toReversed()) {
    const dir = join(root, String(session).padStart(2, "0"), "nested");
    mkdirSync(dir, { recursive: true });
    const event = {
      type: "assistant",
      timestamp: now,
      message: { ...message("a").message, model },
    };
    const padding = session === 1 ? "x".repeat(512 * 1024) + "\n" : "";
    writeFileSync(join(dir, "session.jsonl"), padding + JSON.stringify(event));
  }
  const scan = history();
  const signal = new AbortController().signal;
  const report = await scan("claude", 7, signal);
  expect(report).toMatchObject({ skipped: 0, rows: expected });
  expect(await scan("claude", 7, signal)).toEqual(report);
});
it("propagates cancellation while opening the session directory", async () => {
  mkdirSync(projects());
  const controller = new AbortController();
  const pending = history()("claude", 7, controller.signal);
  controller.abort();
  await expect(pending).rejects.toBe(controller.signal.reason);
});
it("reopens only the overflow on repeated scans larger than the cache", async () => {
  const dir = projects();
  mkdirSync(dir);
  vi.stubEnv("CODEX_HOME", dir);
  const event = JSON.stringify({ ...message("one"), timestamp: new Date().toISOString() });
  for (let i = 0; i < 24; i++) writeFileSync(join(dir, `${i}.jsonl`), event);
  const opens = vi.mocked(open).mockClear();
  const scan = history(16);
  const signal = new AbortController().signal;
  const report = await scan("claude", 7, signal);
  expect(report.rows).toHaveLength(24);
  expect(opens).toHaveBeenCalledTimes(24);
  const refresh = async (days: number) => {
    opens.mockClear();
    const aborted = AbortSignal.abort();
    await expect(scan("codex", days, aborted)).rejects.toBe(aborted.reason);
    const reports = await Promise.all([scan("claude", days, signal), scan("codex", days, signal)]);
    expect(reports).toEqual([report, { rows: [], skipped: 0 }]);
    expect(opens).toHaveBeenCalledTimes(8);
  };
  await refresh(90);
  await refresh(7);
});
it("replaces changed entries in a full cache and reuses space after a deletion", async () => {
  const dir = projects();
  mkdirSync(dir);
  const event = (id: string) =>
    JSON.stringify({ ...message(id), timestamp: new Date().toISOString() });
  const first = join(dir, "a.jsonl");
  const second = join(dir, "b.jsonl");
  const scan = history(2);
  const signal = new AbortController().signal;
  const read = () => scan("claude", 7, signal);
  writeFileSync(first, event("a"));
  await read();
  writeFileSync(second, event("b"));
  await read();
  appendFileSync(second, "\n" + event("c"));
  const opens = vi.mocked(open).mockClear();
  expect((await read()).rows).toMatchObject([{ input: 10 }, { input: 20 }]);
  await read();
  expect(opens).toHaveBeenCalledTimes(1);
  rmSync(first);
  writeFileSync(join(dir, "c.jsonl"), event("d"));
  expect((await read()).rows).toMatchObject([{ input: 20 }, { input: 10 }]);
  await read();
  await read();
  opens.mockClear();
  await read();
  expect(opens).not.toHaveBeenCalled();
});
it("returns only usage aggregates, refreshes changed files and leaves unknown prices unset", async () => {
  const dir = join(projects(), "private-game");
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
