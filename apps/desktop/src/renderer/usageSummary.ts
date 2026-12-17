import type { Provider, UsageRow } from "@rofoundry/contracts";
import type { Days } from "./providers.ts";
export type Data = { provider: Provider; rows: readonly UsageRow[]; skipped: number };
export type Total = { cost: number; tokens: number; missing: number };
type Bucket = { label: string; codex: Total; claude: Total; all: Total };
function empty() {
  return { cost: 0, tokens: 0, missing: 0 };
}

function add(t: Total, tokens: number, cost: number | null) {
  t.tokens += tokens;
  if (cost === null) t.missing += tokens;
  else t.cost += cost;
}
export function summarize(data: readonly Data[], days: Days, now = new Date(), tag?: string) {
  const modelProviders = new Map<string, Provider | null>();
  const byModel = new Map<string, Total>();
  const byDate = new Map<number, Bucket>();
  const overDay = days !== 1;
  const byHour = new Map<number, Bucket | null>();
  const localDate = new Date(now);
  const labels = new Intl.DateTimeFormat(
    tag,
    overDay ? { month: "short", day: "numeric" } : { hour: "2-digit", minute: "2-digit" },
  );
  for (let i = (overDay ? days : 24) - 1; i >= 0; i--) {
    const date = new Date(now);
    if (overDay) {
      date.setHours(0, 0, 0, 0);
      date.setDate(date.getDate() - i);
    } else date.setTime(Math.floor(now.getTime() / 3600000) * 3600000 - i * 3600000);
    const label = labels.format(date);
    byDate.set(date.getTime(), { label, codex: empty(), claude: empty(), all: empty() });
  }
  const all = empty();
  const parts = { Input: 0, "Cache read": 0, "Cache write": 0, Output: 0 };
  const costs = { ...parts };
  let sessions = 0;
  const providers = data.map(({ provider, rows }) => {
    const counts = empty();
    const seen = new Set<number>();
    const providerModels = new Map<string, Total>();
    for (const row of rows) {
      let bucket = overDay ? byHour.get(row.hour) : byDate.get(row.hour);
      if (overDay && bucket === undefined) {
        localDate.setTime(row.hour);
        bucket = byDate.get(localDate.setHours(0, 0, 0, 0)) ?? null;
        byHour.set(row.hour, bucket);
      }
      if (!bucket) continue;
      seen.add(row.session);
      let model = providerModels.get(row.model);
      if (!model) {
        model = byModel.get(row.model) ?? empty();
        byModel.set(row.model, model);
        providerModels.set(row.model, model);
        const owner = modelProviders.get(row.model);
        modelProviders.set(row.model, owner === undefined || owner === provider ? provider : null);
      }
      const tokens = row.input + row.cached + row.written + row.output;
      const cost = row.cost
        ? row.cost.input + row.cost.cached + row.cost.written + row.cost.output
        : null;
      add(counts, tokens, cost);
      add(all, tokens, cost);
      add(model, tokens, cost);
      add(bucket[provider], tokens, cost);
      add(bucket.all, tokens, cost);
      if (row.cost) {
        costs.Input += row.cost.input;
        costs["Cache read"] += row.cost.cached;
        costs["Cache write"] += row.cost.written;
        costs.Output += row.cost.output;
      }
      parts.Input += row.input;
      parts["Cache read"] += row.cached;
      parts["Cache write"] += row.written;
      parts.Output += row.output;
    }
    sessions += seen.size;
    return { provider, counts, sessions: seen.size };
  });
  return {
    all,
    parts,
    costs,
    modelProviders,
    sessions,
    providers,
    models: [...byModel],
    buckets: [...byDate.values()],
  };
}
export type SummaryData = ReturnType<typeof summarize>;
