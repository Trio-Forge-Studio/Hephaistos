import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import {
  type CleanupDictationInput,
  type PlanLimit,
  Provider,
  type ProviderInfo,
  ReasoningEffort,
  type SpeechError,
} from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { providers } from "../agents/Adapters.ts";
import type { TextUsage } from "../agents/Agent.ts";
import * as Providers from "../providers/Providers.ts";
import { makeCleanup } from "./Cleanup.ts";
import {
  type CaseScore,
  type CleanupCase,
  CleanupCategory,
  cleanupCases,
  CleanupSplit,
  mean,
  percentile,
  scoreOutput,
} from "./CleanupScore.ts";

const usage = `Usage: node apps/server/src/speech/evalCleanup.ts [options]
  --models <list>        provider:model[@effort], comma-separated, for example
                         claude:claude-haiku-5-5,codex:gpt-6-luna@low (no effort = the model default)
  --discover             also run every model the providers list
  --providers <list>     providers --discover takes models from (default claude,codex)
  --efforts <list>       efforts --discover tries per model (default low,default)
  --runs <n>             runs per case and model (default 1)
  --concurrency <n>      requests in flight per provider (default 3)
  --only <list>          case ids or categories to run
  --split <dev|test>     run only the dev cases, which prompt changes are tuned on, or the held-out test cases
  --instructions <file>  replace the cleanup instructions, for prompt experiments
  --out <dir>            folder for the results and the report (default: the temp folder)
  --name <stem>          file name of the results and the report
  --merge <files>        render one report from earlier results files, comma-separated
  --replay <file>        run the recorded replies of a results file through the current pipeline
                         again, without calling a model, to measure a change in the code around it
  --list                 print the model catalogs and exit`;

const { values } = parseArgs({
  options: {
    models: { type: "string", default: "" },
    discover: { type: "boolean", default: false },
    providers: { type: "string", default: "claude,codex" },
    efforts: { type: "string", default: "low,default" },
    runs: { type: "string", default: "1" },
    concurrency: { type: "string", default: "3" },
    only: { type: "string" },
    split: { type: "string" },
    instructions: { type: "string" },
    out: { type: "string", default: join(tmpdir(), "hephaistos-cleanup-eval") },
    name: { type: "string" },
    merge: { type: "string" },
    replay: { type: "string" },
    list: { type: "boolean", default: false },
  },
});

const fail = (message: string): never => {
  console.error(message + "\n\n" + usage);
  process.exit(2);
};
const list = (text: string) =>
  text
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
const count = (text: string, name: string) =>
  /^[1-9]\d{0,2}$/.test(text) ? Number(text) : fail(`--${name} takes a number from 1 to 999.`);

type Catalog = Pick<ProviderInfo, "status" | "version" | "plan" | "models">;
interface Config {
  readonly id: string;
  readonly provider: Provider;
  readonly model: string;
  readonly effort?: ReasoningEffort;
  readonly effortLabel: string;
  readonly instructions?: string;
}
type ErrorKind =
  | "guard: empty"
  | "guard: too long"
  | "guard: copied context"
  | "guard: left out"
  | "timeout"
  | "provider";
interface RunRecord extends CaseScore {
  readonly config: string;
  readonly caseId: string;
  readonly category: string;
  readonly run: number;
  readonly called: boolean;
  readonly output: string | null;
  readonly raw: string | null;
  readonly error: { readonly kind: ErrorKind; readonly detail: string } | null;
  readonly latencyMs: number;
  readonly usage: TextUsage | null;
}
interface Session {
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly command: string;
  readonly limits: {
    readonly before: Partial<Record<Provider, readonly PlanLimit[]>>;
    readonly after: Partial<Record<Provider, readonly PlanLimit[]>>;
  };
}
interface Results {
  readonly version: 1;
  readonly sessions: readonly Session[];
  readonly catalogs: Partial<Record<Provider, Catalog>>;
  readonly cases: readonly CleanupCase[];
  readonly configs: readonly Config[];
  readonly records: readonly RunRecord[];
}

const isResults = (value: unknown): value is Results =>
  typeof value === "object" &&
  value !== null &&
  "version" in value &&
  value.version === 1 &&
  "records" in value &&
  Array.isArray(value.records) &&
  "configs" in value &&
  Array.isArray(value.configs);

const errorKind = (detail: string): ErrorKind =>
  detail.includes("returned no text")
    ? "guard: empty"
    : detail.includes("answered the dictation")
      ? "guard: too long"
      : detail.includes("copied the composer")
        ? "guard: copied context"
        : detail.includes("left out most")
          ? "guard: left out"
          : detail.includes("took longer than")
            ? "timeout"
            : "provider";

const isEffort = Schema.is(ReasoningEffort);
const isProvider = Schema.is(Provider);

interface Probe {
  readonly catalog: Catalog;
  readonly limits: readonly PlanLimit[];
}

const probe = (provider: Provider) =>
  Effect.map(Providers.info(provider, true), (info): Probe => ({
    catalog: { status: info.status, version: info.version, plan: info.plan, models: info.models },
    limits: info.limits,
  }));

const probeAll = (names: readonly Provider[]) =>
  Effect.map(
    Effect.forEach(names, (name) => Effect.map(probe(name), (found) => [name, found] as const), {
      concurrency: "unbounded",
    }),
    (found) => new Map(found),
  );

const limitsOf = (found: ReadonlyMap<Provider, Probe>) =>
  Object.fromEntries([...found].map(([name, { limits }]) => [name, limits]));

const configId = (provider: Provider, model: string, effort: string, variant?: string) =>
  `${provider}:${model}@${effort}${variant ? `+${variant}` : ""}`;

function configs(catalogs: Results["catalogs"], instructions?: string): Config[] {
  const found = new Map<string, Config>();
  const variant = instructions && "prompt";
  const add = (provider: Provider, model: string, effort?: ReasoningEffort) => {
    const known = catalogs[provider]?.models.find((item) => item.id === model);
    if (!known) console.warn(`warning: ${provider} does not list ${model}; running it anyway.`);
    const effortLabel =
      effort ?? (known?.defaultEffort ? `default (${known.defaultEffort})` : "default");
    const id = configId(provider, model, effort ?? "default", variant);
    if (!found.has(id))
      found.set(id, {
        id,
        provider,
        model,
        ...(effort && { effort }),
        effortLabel,
        ...(instructions && { instructions }),
      });
  };
  for (const spec of list(values.models)) {
    const match = /^([a-z]+):([^@\s]+)(?:@(\w+))?$/.exec(spec);
    const [, provider, model, effort] = match ?? [];
    if (!isProvider(provider) || !model || (effort && effort !== "default" && !isEffort(effort)))
      fail(`Cannot read the model "${spec}".`);
    else add(provider, model, isEffort(effort) ? effort : undefined);
  }
  if (values.discover) {
    const wanted = list(values.efforts);
    for (const effort of wanted)
      if (effort !== "default" && !isEffort(effort)) fail(`Unknown effort "${effort}".`);
    for (const provider of list(values.providers).filter(isProvider))
      for (const model of catalogs[provider]?.models ?? []) {
        const levels = new Set<string>();
        for (const effort of wanted.filter(isEffort))
          if (model.efforts?.includes(effort)) {
            levels.add(effort);
            add(provider, model.id, effort);
          }
        if (wanted.includes("default") && !levels.has(model.defaultEffort ?? ""))
          add(provider, model.id);
      }
  }
  return [...found.values()];
}

const seconds = (ms: number) => (Number.isFinite(ms) ? (ms / 1000).toFixed(1) : "–");
const percent = (part: number, whole: number) =>
  whole ? `${((100 * part) / whole).toFixed(1)}%` : "–";
const usd = (value: number) => (value >= 0.01 ? `$${value.toFixed(2)}` : `$${value.toFixed(4)}`);
const quote = (text: string) => "`" + JSON.stringify(text).slice(1, -1).replaceAll("`", "'") + "`";
const label = (config: Config) =>
  `${config.provider}:${config.model}${config.instructions ? " (prompt variant)" : ""}`;
const cell = (text: string) => text.replaceAll("|", "\\|").replaceAll("\n", " ");

interface Summary {
  readonly config: Config;
  readonly records: readonly RunRecord[];
  readonly passed: number;
  readonly wer: number;
  readonly answered: number;
  readonly changedClean: number;
  readonly errors: ReadonlyMap<ErrorKind, number>;
  readonly latency: { readonly median: number; readonly p90: number; readonly max: number };
  readonly tokens: number;
  readonly cost: number | null;
  readonly costed: number;
}

const splitOf = (results: Results) => new Map(results.cases.map((item) => [item.id, item.split]));

function summarize(results: Results, split?: CleanupSplit): Summary[] {
  const splits = splitOf(results);
  return results.configs
    .map((config) => {
      const records = results.records.filter(
        (record) => record.config === config.id && (!split || splits.get(record.caseId) === split),
      );
      const errors = new Map<ErrorKind, number>();
      for (const { error } of records)
        if (error) errors.set(error.kind, (errors.get(error.kind) ?? 0) + 1);
      const latencies = records.filter((record) => record.called).map((record) => record.latencyMs);
      const tokens = records.flatMap((record) => (record.usage ? [record.usage.tokens] : []));
      const costs = records.flatMap((record) =>
        record.usage?.usd === undefined ? [] : [record.usage.usd],
      );
      return {
        config,
        records,
        passed: records.filter((record) => record.pass).length,
        wer: mean(records.map((record) => record.wer)),
        answered: records.filter((record) => record.answered.length).length,
        changedClean: records.filter((record) => record.changedClean).length,
        errors,
        latency: {
          median: percentile(latencies, 0.5),
          p90: percentile(latencies, 0.9),
          max: Math.max(...latencies),
        },
        tokens: mean(tokens),
        cost: costs.length ? costs.reduce((sum, value) => sum + value, 0) : null,
        costed: costs.length,
      };
    })
    .filter((summary) => summary.records.length)
    .toSorted(
      (left, right) =>
        right.passed / right.records.length - left.passed / left.records.length ||
        left.wer - right.wer ||
        left.latency.median - right.latency.median,
    );
}

function ranking(lines: string[], title: string, summaries: readonly Summary[]) {
  lines.push(
    "",
    `## ${title}`,
    "",
    "| # | Model | Effort | Cleanups | Pass | Mean WER | Answered | Changed clean | Errors | Median s | p90 s | Max s | Tokens per call | Cost | Cost per 1,000 |",
    "| -: | --- | --- | -: | -: | -: | -: | -: | --- | -: | -: | -: | -: | -: | -: |",
  );
  for (const [index, summary] of summaries.entries()) {
    const { config, records, errors, latency, cost, costed } = summary;
    const errorCount = [...errors.values()].reduce((sum, value) => sum + value, 0);
    const errorText = errorCount
      ? `${errorCount} (${[...errors].map(([kind, value]) => `${value} ${kind}`).join(", ")})`
      : "0";
    lines.push(
      `| ${index + 1} | ${label(config)} | ${config.effortLabel} | ${records.length} | ${percent(summary.passed, records.length)} | ${summary.wer.toFixed(3)} | ${summary.answered} | ${summary.changedClean} | ${errorText} | ${seconds(latency.median)} | ${seconds(latency.p90)} | ${seconds(latency.max)} | ${Number.isFinite(summary.tokens) ? Math.round(summary.tokens).toLocaleString("en-US") : "–"} | ${cost === null ? "–" : usd(cost)} | ${cost === null ? "–" : usd((1000 * cost) / costed)} |`,
    );
  }
}

function render(results: Results) {
  const summaries = summarize(results);
  const lines: string[] = [];
  const total = results.records.length;
  const runs = new Set(results.records.map((record) => record.run)).size;
  lines.push(
    "# Dictation cleanup eval",
    "",
    `${results.cases.length} cases in ${new Set(results.cases.map((item) => item.category)).size} categories, ${summaries.length} model and effort pairs, up to ${runs} runs each, ${total} cleanups in all. Each cleanup runs the app's pipeline: hesitation removal, the request, sanitizing, the guards and the dictionary fix.`,
    "",
    "- **Pass**: share of cleanups where every hard check holds. An error or guard rejection fails.",
    "- **WER**: word error rate against the reference after light normalization, capped at 1 per cleanup. A failed cleanup is measured on the text as heard, which the hub inserts instead.",
    "- **Answered**: cleanups the detector flags as an answer or an instruction followed (opener, added words, much longer, or most reference words dropped).",
    "- **Changed clean**: already-clean dictations that did not come back unchanged.",
    "- **Latency**: wall time of the whole cleanup, errors included, over the cleanups that reached the model.",
    "- **Tokens per call**: Claude counts every input, cache and output token. Codex prints only the tokens it did not serve from its cache, so the two do not compare directly.",
    "- **Cost**: the sum Claude reports for the requests at API prices. Codex on a ChatGPT plan reports no price.",
    "",
  );
  for (const session of results.sessions)
    lines.push(`Run ${session.startedAt} → ${session.finishedAt}: \`${session.command}\``);
  const splits = CleanupSplit.literals.filter((split) =>
    results.cases.some((item) => item.split === split),
  );
  ranking(lines, "Ranking", summaries);
  if (splits.length > 1)
    for (const split of splits)
      ranking(lines, `Ranking on the ${split} cases`, summarize(results, split));
  lines.push("", "## Plan usage", "");
  for (const session of results.sessions)
    for (const provider of Provider.literals) {
      const before = session.limits.before[provider];
      const after = session.limits.after[provider];
      if (!after) continue;
      const rows = (before ?? []).map((limit) => {
        const later = after.find((item) => item.label === limit.label);
        return `${limit.label} ${limit.used}% → ${later ? `${later.used}%` : "?"}`;
      });
      lines.push(`- ${session.startedAt} ${provider}: ${rows.join(", ") || "no limits reported"}`);
    }
  const categories = CleanupCategory.literals.filter((category) =>
    results.cases.some((item) => item.category === category),
  );
  lines.push(
    "",
    "## Pass rate per category",
    "",
    `| Model | Effort | ${categories.join(" | ")} |`,
    `| --- | --- | ${categories.map(() => "-:").join(" | ")} |`,
  );
  for (const { config, records } of summaries)
    lines.push(
      `| ${label(config)} | ${config.effortLabel} | ${categories
        .map((category) => {
          const inside = records.filter((record) => record.category === category);
          return percent(inside.filter((record) => record.pass).length, inside.length);
        })
        .join(" | ")} |`,
    );
  lines.push(
    "",
    "## Hardest cases",
    "",
    "| Case | Category | Failed | Most failed check |",
    "| --- | --- | -: | --- |",
  );
  const hardest = results.cases
    .map((item) => {
      const records = results.records.filter((record) => record.caseId === item.id);
      const failed = records.filter((record) => !record.pass);
      const checks = new Map<string, number>();
      for (const record of failed)
        for (const check of record.checks)
          if (!check.pass) checks.set(check.name, (checks.get(check.name) ?? 0) + 1);
      const worst = [...checks].toSorted((left, right) => right[1] - left[1])[0];
      return { item, records, failed, worst };
    })
    .filter(({ failed }) => failed.length)
    .toSorted(
      (left, right) =>
        right.failed.length / right.records.length - left.failed.length / left.records.length,
    );
  for (const { item, records, failed, worst } of hardest)
    lines.push(
      `| ${item.id} | ${item.category} | ${percent(failed.length, records.length)} | ${worst ? cell(`${worst[0]} (${worst[1]})`) : ""} |`,
    );
  lines.push("", "## Worst failures", "");
  const cases = new Map(results.cases.map((item) => [item.id, item]));
  for (const { config, records } of summaries) {
    const failed = records
      .filter((record) => !record.pass)
      .toSorted((left, right) => right.wer - left.wer);
    if (!failed.length) continue;
    lines.push(`### ${label(config)} · ${config.effortLabel}`, "");
    const shown = new Set<string>();
    for (const record of failed) {
      if (shown.has(record.caseId) || shown.size >= 6) continue;
      shown.add(record.caseId);
      const item = cases.get(record.caseId);
      if (!item) continue;
      lines.push(`- **${record.caseId}** (run ${record.run}, WER ${record.wer.toFixed(2)})`);
      lines.push(`  - heard: ${quote(item.transcript)}`);
      if (item.before || item.after)
        lines.push(`  - around: ${quote(item.before ?? "")} ‸ ${quote(item.after ?? "")}`);
      if (record.output !== null) lines.push(`  - output: ${quote(record.output)}`);
      if (record.error) lines.push(`  - error (${record.error.kind}): ${record.error.detail}`);
      if (record.raw !== null && record.raw !== record.output)
        lines.push(`  - raw reply: ${quote(record.raw)}`);
      lines.push(
        `  - failed: ${record.checks
          .filter((check) => !check.pass)
          .map((check) => cell(check.name))
          .join(
            "; ",
          )}${record.answered.length ? ` (answer signs: ${record.answered.join(", ")})` : ""}`,
      );
    }
    lines.push("");
  }
  lines.push("## Model catalogs", "");
  for (const provider of Provider.literals) {
    const catalog = results.catalogs[provider];
    if (!catalog) continue;
    lines.push(
      `- **${provider}** ${catalog.version} (${catalog.status}, ${catalog.plan || "no plan"})`,
    );
    for (const model of catalog.models)
      lines.push(
        `  - \`${model.id}\` ${model.name}${model.default ? ", default" : ""}: efforts ${model.efforts?.join(", ") || "none"}${model.defaultEffort ? `, default ${model.defaultEffort}` : ""}`,
      );
  }
  return lines.join("\n") + "\n";
}

const write = (results: Results, stem: string) => {
  mkdirSync(values.out, { recursive: true });
  const json = join(values.out, stem + ".json");
  const markdown = join(values.out, stem + ".md");
  writeFileSync(json, JSON.stringify(results, null, 2));
  writeFileSync(markdown, render(results));
  return { json, markdown };
};

const inputFor = (config: Config, item: CleanupCase): CleanupDictationInput => ({
  transcript: item.transcript,
  before: item.before ?? "",
  after: item.after ?? "",
  words: item.words ?? [],
  model: {
    provider: config.provider,
    model: config.model,
    ...(config.effort && { effort: config.effort }),
  },
});

const outcome = (result: Result.Result<string, SpeechError>) =>
  Result.isSuccess(result)
    ? { output: result.success, error: null }
    : {
        output: undefined,
        error: { kind: errorKind(result.failure.detail), detail: result.failure.detail },
      };

const stem = values.name ?? `cleanup-eval-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`;
const command = "evalCleanup.ts " + process.argv.slice(2).join(" ");

if (values.merge) {
  const parts = list(values.merge).map((file) => {
    const value: unknown = JSON.parse(readFileSync(resolve(file), "utf8"));
    return isResults(value) ? value : fail(`${file} is not a cleanup eval results file.`);
  });
  const configsById = new Map(
    parts.flatMap((part) => part.configs).map((config) => [config.id, config]),
  );
  const merged: Results = {
    version: 1,
    sessions: parts
      .flatMap((part) => part.sessions)
      .toSorted((left, right) => left.startedAt.localeCompare(right.startedAt)),
    catalogs: Object.assign({}, ...parts.map((part) => part.catalogs)),
    cases: parts[0]?.cases ?? [],
    configs: [...configsById.values()],
    records: parts.flatMap((part) => part.records),
  };
  const files = write(merged, stem);
  console.log(`results: ${files.json}\nreport:  ${files.markdown}`);
  process.exit(0);
}

if (values.replay) {
  const value: unknown = JSON.parse(readFileSync(resolve(values.replay), "utf8"));
  const recorded = isResults(value)
    ? value
    : fail(`${values.replay} is not a cleanup eval results file.`);
  const current = new Map(cleanupCases().map((item) => [item.id, item]));
  const configsById = new Map(recorded.configs.map((config) => [config.id, config]));
  const startedAt = new Date().toISOString();
  const replayed = await Effect.runPromise(
    Effect.forEach(recorded.records, (record) => {
      const item = current.get(record.caseId);
      const config = configsById.get(record.config);
      if (!item || !config || (record.called && record.raw === null))
        return Effect.succeed(
          item ? { ...record, ...scoreOutput(item, record.output ?? undefined) } : record,
        );
      const clean = makeCleanup({
        generateText: () => Effect.succeed(record.raw ?? ""),
        status: () => Effect.succeed("connected" as const),
      });
      return Effect.map(Effect.result(clean(inputFor(config, item))), (result) => {
        const { output, error } = outcome(result);
        return { ...record, output: output ?? null, error, ...scoreOutput(item, output) };
      });
    }),
  );
  const ids = new Set(replayed.map((record) => record.caseId));
  const files = write(
    {
      ...recorded,
      sessions: [
        ...recorded.sessions,
        {
          startedAt,
          finishedAt: new Date().toISOString(),
          command,
          limits: { before: {}, after: {} },
        },
      ],
      cases: [...current.values()].filter((item) => ids.has(item.id)),
      records: replayed,
    },
    stem,
  );
  console.log(`results: ${files.json}\nreport:  ${files.markdown}`);
  process.exit(0);
}

const runs = count(values.runs, "runs");
const concurrency = count(values.concurrency, "concurrency");
const instructions =
  values.instructions && readFileSync(resolve(values.instructions), "utf8").trim();
const only = values.only === undefined ? undefined : new Set(list(values.only));
const split =
  values.split === undefined || Schema.is(CleanupSplit)(values.split)
    ? values.split
    : fail(`--split takes dev or test.`);
const chosen = cleanupCases().filter(
  (item) =>
    (!only || only.has(item.id) || only.has(item.category)) && (!split || item.split === split),
);
if (!chosen.length) fail("No case matches --only and --split.");

const startedAt = new Date().toISOString();
const before = await Effect.runPromise(probeAll(Provider.literals));
const catalogs: Results["catalogs"] = Object.fromEntries(
  [...before].map(([name, found]) => [name, found.catalog]),
);
if (values.list) {
  for (const provider of Provider.literals) {
    const catalog = catalogs[provider];
    console.log(
      `${provider} ${catalog?.version ?? ""} ${catalog?.status ?? "unknown"} ${catalog?.plan ?? ""}`,
    );
    for (const model of catalog?.models ?? [])
      console.log(
        `  ${provider}:${model.id}  ${model.name}  efforts: ${model.efforts?.join(",") || "none"}${model.defaultEffort ? `  default: ${model.defaultEffort}` : ""}`,
      );
  }
  process.exit(0);
}

const chosenConfigs = configs(catalogs, instructions);
if (!chosenConfigs.length) fail("Name models with --models or use --discover.");

const cwd = mkdtempSync(join(tmpdir(), "Hephaistos-"));
const records: RunRecord[] = [];
const tasks = Array.from({ length: runs }, (_, run) =>
  chosen.flatMap((item) => chosenConfigs.map((config) => ({ config, item, run: run + 1 }))),
).flat();
const snapshot = (finishedAt: string, after: Session["limits"]["after"] = {}): Results => ({
  version: 1,
  sessions: [
    {
      startedAt,
      finishedAt,
      command,
      limits: { before: limitsOf(before), after },
    },
  ],
  catalogs,
  cases: chosen,
  configs: chosenConfigs,
  records,
});

const runTask = ({ config, item, run }: (typeof tasks)[number]) =>
  Effect.gen(function* () {
    let raw: string | null = null;
    let spent: TextUsage | null = null;
    let called = false;
    const clean = makeCleanup({
      generateText: (provider, request) => {
        called = true;
        return Effect.map(
          providers[provider].generateText(cwd, {
            ...request,
            ...(config.instructions && { instructions: config.instructions }),
            onUsage: (value) => {
              spent = value;
            },
          }),
          (text) => (raw = text),
        );
      },
      status: (provider) => Effect.map(Providers.info(provider, false), (info) => info.status),
    });
    const start = performance.now();
    const result = yield* Effect.result(clean(inputFor(config, item)));
    const latencyMs = Math.round(performance.now() - start);
    const { output, error } = outcome(result);
    const record: RunRecord = {
      config: config.id,
      caseId: item.id,
      category: item.category,
      run,
      called,
      output: output ?? null,
      raw,
      error,
      latencyMs,
      usage: spent,
      ...scoreOutput(item, output),
    };
    records.push(record);
    const failed = record.checks.filter((check) => !check.pass).map((check) => check.name);
    console.log(
      `[${records.length}/${tasks.length}] ${config.id} ${item.id} #${run}: ${record.pass ? "pass" : "FAIL"} ${latencyMs} ms${failed.length ? ` (${failed.join("; ")})` : ""}`,
    );
    if (records.length % 20 === 0) write(snapshot(new Date().toISOString()), stem);
  });

console.log(
  `${chosen.length} cases × ${chosenConfigs.length} configs × ${runs} runs = ${tasks.length} cleanups, ${concurrency} at a time per provider`,
);
for (const config of chosenConfigs) console.log(`  ${config.id} (${config.effortLabel})`);
await Effect.runPromise(
  Effect.forEach(
    Provider.literals,
    (provider) =>
      Effect.forEach(
        tasks.filter((task) => task.config.provider === provider),
        runTask,
        { concurrency, discard: true },
      ),
    { concurrency: "unbounded", discard: true },
  ),
);
rmSync(cwd, { recursive: true, force: true });
const used = [...new Set(chosenConfigs.map((config) => config.provider))];
const after = await Effect.runPromise(probeAll(used));
const results = snapshot(new Date().toISOString(), limitsOf(after));
const files = write(results, stem);
for (const part of [undefined, ...CleanupSplit.literals]) {
  const summaries = summarize(results, part);
  if (!summaries.length) continue;
  console.log(`\n${part ? `${part} cases` : "all cases"}`);
  for (const summary of summaries)
    console.log(
      `${summary.config.id.padEnd(44)} pass ${percent(summary.passed, summary.records.length).padStart(6)}  WER ${summary.wer.toFixed(3)}  median ${seconds(summary.latency.median)} s  p90 ${seconds(summary.latency.p90)} s${summary.cost === null ? "" : `  ${usd(summary.cost)}`}`,
    );
}
console.log(`\nresults: ${files.json}\nreport:  ${files.markdown}`);
