import { expect, it } from "vitest";
import { parseCalculation } from "./calculator.ts";

it.each([
  ["30000rbx to eur", 30000, "RBX", "EUR"],
  ["30,000 robux in USD", 30000, "RBX", "USD"],
  ["50 usd to rbx", 50, "USD", "RBX"],
  ["10 eur to gbp", 10, "EUR", "GBP"],
  ["$10 to EUR", 10, "USD", "EUR"],
  ["12.5€ in $", 12.5, "EUR", "USD"],
  ["2m robux to cad", 2000000, "RBX", "CAD"],
  ["10kes to usd", 10, "KES", "USD"],
  ["£10", 10, "GBP", "USD"],
  ["10 usd", 10, "USD", "RBX"],
  [" 30k rbx ", 30000, "RBX", "USD"],
  ["1.5K ROBUX", 1500, "RBX", "USD"],
  ["1.001k rbx", 1001, "RBX", "USD"],
  ["1,234.50 xyz IN Robux", 1234.5, "XYZ", "RBX"],
])("parses %s without looking up rates", (query, amount, from, to) => {
  expect(parseCalculation(query)).toEqual({ kind: "conversion", amount, from, to });
});

it.each([
  ["2 + 3 * 4", 14],
  ["3,000 × 4 ÷ 2", 6000],
  ["(2 + 3) * 4", 20],
  ["(120 + 30) × 4", 600],
  ["8 / 4 / 2", 1],
  ["2^3^2", 512],
  ["-2^2", -4],
  ["(-2)^2", 4],
  ["2^-3", 0.125],
  ["-.5 * -1.5", 0.75],
  ["200 * (10 + 5)%", 30],
  ["25%", 0.25],
])("evaluates %s", (query, value) => {
  expect(parseCalculation(query)).toEqual({ kind: "math", value });
});

it("leaves numbers, searches and unmatched currency text to navigation", () => {
  for (const query of [
    "",
    "30000",
    "30,000",
    "30k",
    "-12.5",
    ".5",
    "devex",
    "3 fps",
    "1 + settings",
    "1,23 rbx",
    "50 to eur",
    "(".repeat(10000) + "1",
    "$10 gbp to usd",
  ]) {
    expect(parseCalculation(query), query).toBeUndefined();
  }
});

it.each([
  ["(2+3", "Missing closing parenthesis"],
  ["1+", "Incomplete expression"],
  ["1/(2-2)", "Cannot divide by zero"],
  ["(-1)^.5", "Result is not a real number"],
])("explains why %s has no answer", (query, message) => {
  expect(parseCalculation(query)).toEqual({ kind: "error", message });
});

it("rejects malformed and overflowing calculations", () => {
  for (const query of [
    "1 2+3",
    "2+3)",
    "2(3)",
    "2..1+3",
    "5%%",
    "(1/0)^0",
    "10^500",
    "9".repeat(400) + "rbx",
  ]) {
    expect(parseCalculation(query)?.kind, query).toBe("error");
  }
});
