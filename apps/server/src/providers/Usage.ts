import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { ProviderError, type Provider, type UsageRow } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import prices from "./prices.json" with { type: "json" };

const batchSize = 8;
const hourMs = 3600000;
type Counts = { input: number; cached: number; written: number; output: number };
type Sample = Counts & { hour: number; model: string };
const rates: Readonly<Record<string, readonly number[]>> = prices;
const estimate = (row: Sample) => {
  const price = rates[row.model.replace(/-\d{8}$/, "")];
  if (!Array.isArray(price)) return null;
  return {
    input: (row.input * price[0]) / 1e6,
    cached: (row.cached * price[1]) / 1e6,
    written: (row.written * price[2]) / 1e6,
    output: (row.output * price[3]) / 1e6,
  };
};
const count = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
const record = (value: unknown) => (isRecord(value) ? value : {});
const modelName = (value: unknown) =>
  typeof value === "string" && /^[\w.[\]:+/-]{1,128}$/.test(value) ? value : "Unknown model";
function tokens(raw: unknown, codex: boolean): Counts {
  const usage = record(raw);
  const cached = count(codex ? usage.cached_input_tokens : usage.cache_read_input_tokens);
  return {
    input: Math.max(0, count(usage.input_tokens) - (codex ? cached : 0)),
    cached,
    written: count(usage.cache_creation_input_tokens),
    output: count(usage.output_tokens),
  };
}

export async function collect(lines: AsyncIterable<string>, provider: Provider) {
  const rows = new Map<string, Sample>();
  const messages = new Set<string>();
  let model = "Unknown model";
  let total = 0;
  for await (const line of lines) {
    if (
      provider === "codex"
        ? !line.includes('"token_count"') && !line.includes('"turn_context"')
        : !line.includes('"usage"') || !line.includes('"assistant"')
    )
      continue;
    let event: Record<string, unknown>;
    try {
      event = record(JSON.parse(line));
    } catch {
      continue;
    }
    const timestamp = typeof event.timestamp === "string" ? Date.parse(event.timestamp) : NaN;
    if (!Number.isFinite(timestamp)) continue;
    const hour = Math.floor(timestamp / hourMs) * hourMs;
    let value: Counts;
    if (provider === "codex") {
      const payload = record(event.payload);
      if (event.type === "turn_context") {
        model = modelName(payload.model);
        continue;
      }
      if (event.type !== "event_msg" || payload.type !== "token_count") continue;
      const info = record(payload.info);
      const current = count(record(info.total_token_usage).total_tokens);
      if (current && current === total) continue;
      total = current;
      value = tokens(info.last_token_usage, true);
    } else {
      if (event.type !== "assistant") continue;
      const message = record(event.message);
      if (!message.usage || message.model === "<synthetic>") continue;
      if (typeof message.id === "string") {
        if (messages.has(message.id)) continue;
        messages.add(message.id);
      }
      model = modelName(message.model);
      value = tokens(message.usage, false);
    }
    if (!value.input && !value.cached && !value.output && !value.written) continue;
    const key = hour + " " + model;
    const previous = rows.get(key);
    if (previous) {
      previous.input += value.input;
      previous.cached += value.cached;
      previous.output += value.output;
      previous.written += value.written;
    } else rows.set(key, { hour, model, ...value });
  }
  return [...rows.values()];
}

const root = (provider: Provider) =>
  provider === "codex"
    ? join(process.env.CODEX_HOME || join(homedir(), ".codex"), "sessions")
    : join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
type Entry = { size: number; mtime: number; rows: Sample[] };
export function history() {
  const cache = new Map<string, Entry>();
  return async (provider: Provider, days: number, signal: AbortSignal) => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - days + 1);
    const cutoff = days === 1 ? (Math.floor(Date.now() / hourMs) - 23) * hourMs : start.getTime();
    const rows: UsageRow[] = [];
    let skipped = 0;
    let session = 0;
    const read = async (path: string) => {
      const { size, mtimeMs } = await stat(path);
      signal.throwIfAborted();
      if (mtimeMs < cutoff) return undefined;
      const cached = cache.get(path);
      if (cached && cached.size === size && cached.mtime === mtimeMs) return cached.rows;
      const stream = createReadStream(path, {
        encoding: "utf8",
        signal,
        highWaterMark: 256 * 1024,
      });
      const samples = await collect(
        createInterface({ input: stream, crlfDelay: Infinity }),
        provider,
      );
      signal.throwIfAborted();
      if (cache.size >= 4096) cache.delete(cache.keys().next().value ?? "");
      cache.set(path, { size, mtime: mtimeMs, rows: samples });
      return samples;
    };
    const batch: string[] = [];
    const flush = async () => {
      signal.throwIfAborted();
      const results = await Promise.allSettled(batch.map(read));
      signal.throwIfAborted();
      batch.length = 0;
      for (const result of results) {
        if (result.status === "rejected") {
          skipped++;
          continue;
        }
        if (!result.value) continue;
        session++;
        for (const sample of result.value) {
          if (sample.hour >= cutoff && sample.hour <= Date.now())
            rows.push({ ...sample, session, cost: estimate(sample) });
        }
      }
    };
    async function* paths(folder: string): AsyncGenerator<string> {
      signal.throwIfAborted();
      const entries = await readdir(folder, { withFileTypes: true }).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") skipped++;
          return [];
        },
      );
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const file of entries) {
        signal.throwIfAborted();
        const path = join(folder, file.name);
        if (file.isDirectory()) yield* paths(path);
        else if (file.isFile() && file.name.endsWith(".jsonl")) yield path;
      }
    }
    for await (const path of paths(root(provider))) {
      batch.push(path);
      if (batch.length === batchSize) await flush();
    }
    await flush();
    return { rows, skipped };
  };
}
export function makeUsage() {
  const scan = history();
  return ({ provider, days }: { provider: Provider; days: number }) =>
    Effect.tryPromise({
      try: (signal) => scan(provider, days, signal),
      catch: () => new ProviderError({ message: "Could not read local session usage." }),
    });
}
