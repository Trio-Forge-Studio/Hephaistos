import { it, expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { makeExchangeRates } from "./ExchangeRates.ts";

it.effect("uses dated reference rates on a first offline launch", () =>
  Effect.gen(function* () {
    const read = makeExchangeRates(async () => new Response(null, { status: 503 }));
    const table = yield* read();
    expect(table.offline).toBe(true);
    expect(table.quotes["EUR"]).toEqual({ date: "2026-12-11", rate: 0.92404 });
  }),
);

it.effect("keeps the last usable fiat quotes when a refresh is invalid", () =>
  Effect.gen(function* () {
    const euro = { date: "2026-12-12", base: "USD", quote: "EUR", rate: 0.9 };
    const read = makeExchangeRates(async () => Response.json([euro, { ...euro, quote: "BTC" }]));
    const table = yield* read();
    expect(table.offline).toBe(false);
    expect(table.quotes["BTC"]).toBeUndefined();
    euro.rate = 0;
    expect(yield* read()).toEqual({
      offline: true,
      quotes: { EUR: { date: "2026-12-12", rate: 0.9 } },
    });
  }),
);
