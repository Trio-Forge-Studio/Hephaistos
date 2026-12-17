import { messagesAtom, registry } from "./i18n/runtime.ts";
import type { Conversation, Message, TurnUsage, UsageSummary } from "@rofoundry/contracts";
import * as Stream from "effect/Stream";

type UsageState = { count: number; usage: UsageSummary | undefined };

export const withThreadUsage = Stream.mapAccum(
  (): UsageState | undefined => undefined,
  (previous, conversation: Conversation) => {
    const { messages, earlierUsage } = conversation;
    const count = messages.length;
    if (previous?.count === count) {
      return [previous, [{ ...conversation, usage: previous.usage }]];
    }
    const usage = previous
      ? threadUsage(messages.slice(previous.count), previous.usage)
      : threadUsage(messages, earlierUsage);
    return [{ count, usage }, [{ ...conversation, usage }]];
  },
);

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
  if (
    tokenTurns === earlier?.tokenTurns &&
    costTurns === earlier.costTurns &&
    earlier.usd === (costTurns ? usd : undefined)
  )
    return earlier;
  return { input, cached, written, output, tokenTurns, costTurns, ...(costTurns ? { usd } : {}) };
}

export function formatCost(usd: number, tag: string) {
  return usd.toLocaleString(tag, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
    useGrouping: false,
  });
}

export function usageLabel(
  usage: TurnUsage,
  hasTokens = true,
  messages = registry.get(messagesAtom),
) {
  const count = usage.input + usage.cached + usage.written + usage.output;
  return [
    hasTokens && messages.threads.tokens(count),
    usage.usd !== undefined && formatCost(usage.usd, messages.tag),
  ]
    .filter(Boolean)
    .join(" · ");
}
