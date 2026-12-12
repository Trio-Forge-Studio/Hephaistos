import type { Message, TurnUsage, UsageSummary } from "@hephaistos/contracts";

export function threadUsage(messages: readonly Message[], earlier?: UsageSummary) {
  let {
    input = 0,
    cached = 0,
    written = 0,
    output = 0,
    tokenTurns = 0,
    costTurns = 0,
    usd = 0,
  } = earlier ?? {};
  for (const message of messages) {
    if (message.kind === "usage" && message.usage) {
      const usage = message.usage;
      input += usage.input;
      cached += usage.cached;
      written += usage.written;
      output += usage.output;
      tokenTurns++;
      if (usage.usd !== undefined) {
        costTurns++;
        usd += usage.usd;
      }
    } else if (message.kind === "cost" && /^\$\d+(?:\.\d+)?$/.test(message.text)) {
      costTurns++;
      usd += Number(message.text.slice(1));
    }
  }
  if (!tokenTurns && !costTurns) return undefined;
  return { input, cached, written, output, tokenTurns, costTurns, ...(costTurns ? { usd } : {}) };
}

export function usageLabel(usage: TurnUsage, hasTokens = true) {
  const count = usage.input + usage.cached + usage.written + usage.output;
  return [
    hasTokens && count.toLocaleString() + (count === 1 ? " token" : " tokens"),
    usage.usd !== undefined && "$" + usage.usd.toFixed(4),
  ]
    .filter(Boolean)
    .join(" · ");
}
