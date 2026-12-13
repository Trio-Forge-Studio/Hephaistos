import { expect, it } from "vitest";
import { estimateUsd, parseRobux, rates } from "./devEx.ts";

it("accepts whole Earned Robux with or without thousands separators", () => {
  expect(parseRobux(" 1,234,567 ")).toBe(1234567);
  expect(parseRobux("30000")).toBe(30000);
  expect(parseRobux("0")).toBe(0);
});

it("rejects malformed, fractional and imprecise amounts", () => {
  for (const input of [
    "",
    " ",
    "3,00",
    "30,,000",
    "3000,000",
    "1.5",
    "-1",
    "3e4",
    "0xff",
    "9007199254740993",
  ]) {
    expect(parseRobux(input), input).toBeUndefined();
  }
});

it("quotes the cash out minimum at standard, eligible purchase and legacy rates", () => {
  expect(rates.map((rate) => estimateUsd(30000, rate))).toEqual(["$114.00", "$162.00", "$105.00"]);
});

it("rounds half cents up and groups large dollar amounts", () => {
  expect(estimateUsd(25, rates[0])).toBe("$0.10");
  expect(estimateUsd(1000001, rates[0])).toBe("$3,800.00");
  expect(estimateUsd(0, rates[0])).toBe("$0.00");
});
