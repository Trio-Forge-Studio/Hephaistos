import type { ExchangeRates } from "@hephaistos/contracts";
import type { Calculation } from "./calculator.ts";

type Conversion = Extract<Calculation, { kind: "conversion" }>;

export const devExRates = [
  { value: "standard", label: "Standard DevEx · $0.0038", units: 38 },
  { value: "eligible", label: "Eligible US 18+ · $0.0054", units: 54 },
  { value: "legacy", label: "Before Sep 5, 2025 · $0.0035", units: 35 },
] as const;

export function convert(
  { from, to, amount }: Conversion,
  table: ExchangeRates,
  devEx: (typeof devExRates)[number],
) {
  const quote = (code: string) => {
    if (code === "RBX") return { rate: 10000 / devEx.units, date: "" };
    if (code === "USD") return { rate: 1, date: "" };
    return table.quotes[code];
  };
  const source = quote(from);
  const target = quote(to);
  if (!source || !target) return undefined;
  const unit = target.rate / source.rate;
  const dollars = from === "RBX" ? (amount * devEx.units) / 10000 : amount / source.rate;
  const value = from === to ? amount : dollars * target.rate;
  const dates = [...new Set([source.date, target.date].filter(Boolean))].toSorted();
  return { unit, value, dates };
}

export function money(value: number, currency: string) {
  const tiny = value !== 0 && Math.abs(value) < 0.01;
  const options: Intl.NumberFormatOptions =
    currency === "RBX" ? { maximumFractionDigits: 0 } : { style: "currency", currency };
  if (tiny) options.maximumSignificantDigits = 4;
  return value.toLocaleString("en-US", options);
}
