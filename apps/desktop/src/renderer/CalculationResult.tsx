import { useAtomValue } from "@effect/atom-react";
import type { ExchangeRates } from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ArrowLeftRight, Check, Copy, Equal } from "lucide-react";
import { type Ref, useState } from "react";

import { exchangeRatesAtom } from "./atoms.ts";
import type { Calculation } from "./calculator.ts";
import { convert, devExRates, money } from "./currency.ts";
import { Select } from "./ui/select.tsx";

const local = Atom.make(AsyncResult.success<ExchangeRates>({ quotes: {}, offline: false }));
const names = new Intl.DisplayNames("en", { type: "currency" });
const currencies = [
  "RBX",
  "USD",
  "EUR",
  ...Intl.supportedValuesOf("currency").filter((code) => code !== "USD" && code !== "EUR"),
].map((value) => ({
  value,
  label: value + " · " + (value === "RBX" ? "Robux" : names.of(value)),
}));

interface Props {
  calculation: Calculation;
  replace: (value: string) => void;
  copy: Ref<HTMLButtonElement>;
}

function CopyResult({ value, button }: { value: string; button: Props["copy"] }) {
  const [message, setMessage] = useState("");
  return (
    <button
      ref={button}
      className="toolbar gap-2 text-xs"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setMessage("Copied");
        } catch {
          setMessage("Copy failed");
        }
      }}
    >
      {message === "Copied" ? <Check size={14} className="text-ember" /> : <Copy size={14} />}
      <span aria-live="polite">{message || "Copy result"}</span>
      <kbd>Enter</kbd>
    </button>
  );
}

export function CalculationResult({ calculation, replace, copy }: Props) {
  const [rate, setRate] = useState<(typeof devExRates)[number]>(devExRates[0]);
  const needsRates =
    calculation.kind === "conversion" &&
    [calculation.from, calculation.to].some((code) => code !== "USD" && code !== "RBX");
  const table = useAtomValue(needsRates ? exchangeRatesAtom : local);

  if (calculation.kind === "error")
    return (
      <p role="status" className="px-5 py-6 text-muted">
        {calculation.message}
      </p>
    );
  if (calculation.kind === "math") {
    const result = Number(calculation.value.toPrecision(15)) || 0;
    return (
      <>
        <div className="flex items-center gap-4 px-5 py-7">
          <Equal className="shrink-0 text-ember" size={22} />
          <output className="text-3xl font-semibold tracking-tight tabular-nums wrap-anywhere">
            {result.toLocaleString("en-US", { maximumSignificantDigits: 15 })}
          </output>
        </div>
        <footer className="flex items-center justify-between border-t border-line px-3 py-1.5 text-xs text-muted">
          <span className="pl-2">Calculator</span>
          <CopyResult key={result} button={copy} value={String(result)} />
        </footer>
      </>
    );
  }
  if (!AsyncResult.isSuccess(table))
    return (
      <p role="status" className="px-5 py-6 text-muted">
        {AsyncResult.isInitial(table) ? "Getting exchange rates…" : "Exchange rates unavailable."}
      </p>
    );

  const { amount, from, to } = calculation;
  const result = convert(calculation, table.value, rate);
  if (!result)
    return (
      <p role="status" className="px-5 py-6 text-muted">
        No exchange rate for {from} to {to}.
      </p>
    );
  const { value, dates, unit } = result;
  const robux = from === "RBX" || to === "RBX";
  const options = needsRates
    ? currencies.filter(
        ({ value: code }) => code === "USD" || code === "RBX" || table.value.quotes[code],
      )
    : currencies;
  const output = money(value, to);
  const change = (source: string, target: string) => replace(`${amount} ${source} to ${target}`);
  return (
    <>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4 px-5 pt-5 pb-4">
        <div className="min-w-0 [&_button]:-ml-1.5 [&_button]:max-w-full">
          <Select
            label="From currency"
            variant="ghost"
            items={options}
            value={from}
            onValueChange={(code) => change(code, to)}
          />
          <div className="mt-1 text-2xl font-medium tracking-tight tabular-nums wrap-anywhere">
            {amount.toLocaleString("en-US", { maximumSignificantDigits: 15 })}
          </div>
        </div>
        <button
          className="icon size-9 rounded-full border border-line"
          aria-label="Swap currencies"
          title="Swap currencies"
          onClick={() => change(to, from)}
        >
          <ArrowLeftRight size={16} />
        </button>
        <div className="min-w-0 [&_button]:-ml-1.5 [&_button]:max-w-full">
          <Select
            label="To currency"
            variant="ghost"
            items={options}
            value={to}
            onValueChange={(code) => change(from, code)}
          />
          <output className="mt-1 block text-2xl font-semibold tracking-tight text-mark tabular-nums wrap-anywhere">
            {output}
          </output>
        </div>
      </div>
      <div className="flex flex-wrap justify-between gap-2 px-5 pb-4 text-xs text-muted">
        <span>
          1 {from} = {unit.toLocaleString("en-US", { maximumSignificantDigits: 6 })} {to}
        </span>
        {dates.length > 0 && (
          <span>
            {table.value.offline && "Offline · "}Frankfurter · {dates.join(" / ")}
          </span>
        )}
        {from === "RBX" && amount < 30000 && (
          <span className="w-full">DevEx cash-outs require at least 30,000 Earned Robux.</span>
        )}
      </div>
      <footer className="flex items-center justify-between border-t border-line px-3 py-1.5 text-xs text-muted">
        {robux ? (
          <Select
            label="DevEx rate"
            items={[...devExRates]}
            value={rate.value}
            variant="ghost"
            onValueChange={(key) => setRate(devExRates.find((item) => item.value === key) ?? rate)}
          />
        ) : (
          <span className="pl-2">Currency converter</span>
        )}
        <CopyResult key={output} button={copy} value={output.replace(/[^\d.-]/g, "")} />
      </footer>
    </>
  );
}
