import { expect, it } from "vitest";
import { convert, devExRates, money } from "./currency.ts";

const table = {
  offline: false,
  quotes: {
    EUR: { rate: 0.9, date: "2026-12-11" },
    GBP: { rate: 0.75, date: "2026-12-10" },
  },
};
const [standard] = devExRates;

it("quotes 30,000 Earned Robux at all three DevEx rates", () => {
  const query = { kind: "conversion", amount: 30000, from: "RBX", to: "USD" } as const;
  expect(devExRates.map((rate) => convert(query, table, rate)?.value)).toEqual([114, 162, 105]);
  expect(convert({ ...query, to: "EUR" }, table, standard)?.value).toBeCloseTo(102.6);
  expect(
    convert({ ...query, amount: 114, from: "USD", to: "RBX" }, table, standard)?.value,
  ).toBeCloseTo(30000);
});

it("crosses fiat rates through USD and reports both observation dates", () => {
  const query = { kind: "conversion", amount: 90, from: "EUR", to: "GBP" } as const;
  const result = convert(query, table, standard);
  expect(result?.value).toBe(75);
  expect(result?.dates).toEqual(["2026-12-10", "2026-12-11"]);
  expect(convert({ ...query, to: "XYZ" }, table, standard)).toBeUndefined();
});

it("rounds only for display and keeps small amounts visible", () => {
  expect(money(0.095, "USD")).toBe("$0.10");
  expect(money(0.0038, "USD")).toBe("$0.0038");
  expect(money(110.87, "JPY")).toBe("¥111");
  expect(money(30000, "RBX")).toBe("30,000");
});
