import type { Provider, UsageRow } from "@hephaistos/contracts";
import type { Days } from "./providers.ts";
export type Data = { provider: Provider; rows: readonly UsageRow[]; skipped: number };
export type Total = { cost: number; tokens: number; missing: number };
function empty() {
  return { cost: 0, tokens: 0, missing: 0 };
}

function add(t: Total, tokens: number, cost: number | null) {
  t.tokens += tokens;
  if (cost === null) t.missing += tokens;
  else t.cost += cost;
}
export function summarize(data: readonly Data[], days: Days, now = new Date()) {
  const modelProviders = new Map<string, Provider | null>();
  const byModel = new Map<string, Total>();
  const byDate = new Map<number, { label: string; codex: Total; claude: Total; all: Total }>();
  const overDay = days !== 1;
  const labels = new Intl.DateTimeFormat(
    undefined,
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
    for (const row of rows) {
      const date = new Date(row.hour);
      const bucket = byDate.get(overDay ? date.setHours(0, 0, 0, 0) : row.hour);
      if (!bucket) continue;
      seen.add(row.session);
      const model = byModel.get(row.model) ?? empty();
      byModel.set(row.model, model);
      const owner = modelProviders.get(row.model);
      modelProviders.set(row.model, owner === undefined || owner === provider ? provider : null);
      const tokens = row.input + row.cached + row.written + row.output;
      const cost = row.cost
        ? row.cost.input + row.cost.cached + row.cost.written + row.cost.output
        : null;
      for (const total of [counts, all, model, bucket[provider], bucket.all])
        add(total, tokens, cost);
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
