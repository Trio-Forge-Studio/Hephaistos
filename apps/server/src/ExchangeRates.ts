import { ExchangeQuote, type ExchangeRates } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import snapshot from "./exchangeRates.json" with { type: "json" };

const currencies = new Set(Intl.supportedValuesOf("currency"));
const decode = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      ...ExchangeQuote.fields,
      base: Schema.Literal("USD"),
      quote: Schema.String,
    }),
  ),
);

export function makeExchangeRates(request = fetch) {
  let quotes: ExchangeRates["quotes"] = Object.fromEntries(
    Object.entries(snapshot.rates).map(([code, rate]) => [code, { rate, date: snapshot.date }]),
  );
  return () =>
    Effect.promise(async (signal) => {
      try {
        const response = await request("https://api.frankfurter.dev/v2/rates?base=USD", {
          signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]),
        });
        if (!response.ok) return { quotes, offline: true };
        const rows = decode(await response.json());
        const latest = Object.fromEntries(
          rows
            .filter((row) => currencies.has(row.quote))
            .map(({ quote, rate, date }) => [quote, { rate, date }]),
        );
        if (!latest["EUR"]) return { quotes, offline: true };
        quotes = latest;
        return { quotes, offline: false };
      } catch {
        return { quotes, offline: true };
      }
    });
}
