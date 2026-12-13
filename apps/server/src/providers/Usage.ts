import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { ProviderError, Provider, type UsageRow } from "@hephaistos/contracts";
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

async function* readChunks(path: string, size: number, signal: AbortSignal) {
  const file = await open(path, "r");
  try {
    const buffer = Buffer.allocUnsafe(Math.min(size, 256 * 1024) || 64 * 1024);
    while (true) {
      signal.throwIfAborted();
      // eslint-disable-next-line no-await-in-loop -- Each read overwrites the preceding chunk.
      const { bytesRead } = await file.read(buffer);
      signal.throwIfAborted();
      if (!bytesRead) return;
      yield buffer.subarray(0, bytesRead);
    }
  } finally {
    await file.close();
  }
}

const lineFeed = 10;
const carriageReturn = 13;
const otherSeparators = /[\r\u2028\u2029]/;

function includesMarker(marker: string) {
  const bytes = Buffer.from(marker);
  return (line: Buffer | string) =>
    typeof line === "string" ? line.includes(marker) : line.includes(bytes);
}
const hasTokenCount = includesMarker('"token_count"');
const hasTurnContext = includesMarker('"turn_context"');
const hasUsage = includesMarker('"usage"');
const hasAssistant = includesMarker('"assistant"');

async function readUsageLines(
  chunks: AsyncIterable<Buffer>,
  provider: Provider,
  add: (line: string) => void,
) {
  const relevant = (line: Buffer | string) =>
    provider === "codex"
      ? hasTokenCount(line) || hasTurnContext(line)
      : hasUsage(line) && hasAssistant(line);
  function consume(bytes: Buffer) {
    if (!relevant(bytes)) return;
    const end = bytes.at(-1) === carriageReturn ? bytes.length - 1 : bytes.length;
    const line = bytes.toString("utf8", 0, end);
    if (otherSeparators.test(line)) {
      for (const part of line.split(otherSeparators)) if (relevant(part)) add(part);
    } else add(line);
  }
  const fragments: Buffer[] = [];
  for await (const chunk of chunks) {
    let start = 0;
    for (let end = chunk.indexOf(lineFeed); end !== -1; end = chunk.indexOf(lineFeed, start)) {
      const line = chunk.subarray(start, end);
      if (fragments.length) {
        fragments.push(line);
        consume(Buffer.concat(fragments));
        fragments.length = 0;
      } else consume(line);
      start = end + 1;
    }
    if (start < chunk.length) fragments.push(Buffer.from(chunk.subarray(start)));
  }
  if (fragments.length) consume(Buffer.concat(fragments));
}

export async function collect(chunks: AsyncIterable<Buffer>, provider: Provider) {
  const rows = new Map<string, Sample>();
  const messages = new Set<string>();
  let model = "Unknown model";
  let total = 0;
  await readUsageLines(chunks, provider, (line) => {
    let event: Record<string, unknown>;
    try {
      event = record(JSON.parse(line));
    } catch {
      return;
    }
    const timestamp = typeof event.timestamp === "string" ? Date.parse(event.timestamp) : NaN;
    if (!Number.isFinite(timestamp)) return;
    const hour = Math.floor(timestamp / hourMs) * hourMs;
    let value: Counts;
    if (provider === "codex") {
      const payload = record(event.payload);
      if (event.type === "turn_context") {
        model = modelName(payload.model);
        return;
      }
      if (event.type !== "event_msg" || payload.type !== "token_count") return;
      const info = record(payload.info);
      const current = count(record(info.total_token_usage).total_tokens);
      if (current && current === total) return;
      total = current;
      value = tokens(info.last_token_usage, true);
    } else {
      if (event.type !== "assistant") return;
      const message = record(event.message);
      if (!message.usage || message.model === "<synthetic>") return;
      if (typeof message.id === "string") {
        if (messages.has(message.id)) return;
        messages.add(message.id);
      }
      model = modelName(message.model);
      value = tokens(message.usage, false);
    }
    if (!value.input && !value.cached && !value.output && !value.written) return;
    const key = hour + " " + model;
    const previous = rows.get(key);
    if (previous) {
      previous.input += value.input;
      previous.cached += value.cached;
      previous.output += value.output;
      previous.written += value.written;
    } else rows.set(key, { hour, model, ...value });
  });
  return [...rows.values()];
}

const root = (provider: Provider) =>
  provider === "codex"
    ? join(process.env.CODEX_HOME || join(homedir(), ".codex"), "sessions")
    : join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
type Entry = { size: number; mtime: number; rows: Sample[]; lastSeen: number };
export function history(capacity = 4096) {
  const cache = new Map<string, Entry>();
  let generation = 0;
  let activeScans = 0;
  const scan = async (provider: Provider, days: number, signal: AbortSignal) => {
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
      if (cached && cached.size === size && cached.mtime === mtimeMs) {
        cached.lastSeen = generation;
        return cached.rows;
      }
      const samples = await collect(readChunks(path, size, signal), provider);
      signal.throwIfAborted();
      if (cache.size < capacity || cache.has(path)) {
        cache.set(path, { size, mtime: mtimeMs, rows: samples, lastSeen: generation });
      }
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
  return async (provider: Provider, days: number, signal: AbortSignal) => {
    activeScans++;
    try {
      const report = await scan(provider, days, signal);
      if (activeScans > 1) return report;
      if (cache.size === capacity) {
        for (const [path, entry] of cache) {
          if (generation - entry.lastSeen >= Provider.literals.length) cache.delete(path);
        }
      }
      generation++;
      return report;
    } finally {
      activeScans--;
    }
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
