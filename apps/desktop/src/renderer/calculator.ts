type CalculationError = { kind: "error"; message: string };
export type Calculation =
  | { kind: "math"; value: number }
  | { kind: "conversion"; amount: number; from: string; to: string }
  | CalculationError;

const number = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+`;
const unit = String.raw`robux|[a-z]{3}|[$€£]`;
const currency = new RegExp(
  String.raw`^([$€£])?\s*(${number})([km])?\s*(${unit})?(?:\s+(?:to|in)\s+(${unit}))?$`,
  "i",
);
const tokenPattern = new RegExp(String.raw`${number}|\S`, "g");
const aliases: Record<string, string> = { $: "USD", "€": "EUR", "£": "GBP", ROBUX: "RBX" };
const currencies = new Set(["RBX", ...Intl.supportedValuesOf("currency")]);
const precedence: Record<string, number> = { "+": 1, "-": 1, "*": 2, "/": 2, "^": 3 };

function code(symbol: string) {
  return aliases[symbol.toUpperCase()] ?? symbol.toUpperCase();
}

export function parseCalculation(query: string): Calculation | undefined {
  const input = query.trim().replaceAll("×", "*").replaceAll("÷", "/").replaceAll("−", "-");
  if (input.length > 512) return undefined;
  const match = currency.exec(input);
  if (match) {
    const [, symbol, digits, suffix, source, target] = match;
    if (symbol && source) return undefined;
    const from = code(symbol ?? source ?? "");
    if (!from || (!target && !currencies.has(from))) return undefined;
    const scale = suffix?.toLowerCase() === "m" ? "e6" : suffix ? "e3" : "";
    const amount = Number(digits?.replaceAll(",", "") + scale);
    if (!Number.isFinite(amount) || amount > Number.MAX_SAFE_INTEGER) {
      return { kind: "error", message: "Amount is too large" };
    }
    return {
      kind: "conversion",
      amount,
      from,
      to: target ? code(target) : from === "USD" ? "RBX" : "USD",
    };
  }

  if (!/^[\d\s.,+*/^%()-]+$/.test(input) || !/\d/.test(input) || !/[+*/^%()-]/.test(input)) {
    return undefined;
  }
  if (/^[+-](?:\d+\.?\d*|\.\d+)$/.test(input)) return undefined;
  return evaluate(input);
}

function evaluate(input: string): Calculation {
  const tokens = input.match(tokenPattern) ?? [];
  const invalid: CalculationError = { kind: "error", message: "Invalid expression" };
  const overflow: CalculationError = { kind: "error", message: "Result is out of range" };
  let index = 0;

  function expression(minimum: number): number | CalculationError {
    const token = tokens[index++];
    let value: number;
    if (token === "(") {
      const inner = expression(0);
      if (typeof inner !== "number") return inner;
      if (tokens[index++] !== ")") return { kind: "error", message: "Missing closing parenthesis" };
      value = inner;
    } else if (token === "-" || token === "+") {
      const operand = expression(3);
      if (typeof operand !== "number") return operand;
      value = token === "-" ? -operand : operand;
    } else {
      if (!token) return { kind: "error", message: "Incomplete expression" };
      if (token === ",") return invalid;
      value = Number(token.replaceAll(",", ""));
      if (Number.isNaN(value)) return invalid;
      if (!Number.isFinite(value)) return overflow;
    }

    if (tokens[index] === "%") {
      index++;
      value /= 100;
    }
    while (true) {
      const op = tokens[index];
      if (!op) return value;
      const score = precedence[op];
      if (score === undefined || score < minimum) return value;
      index++;
      const right = expression(op === "^" ? score : score + 1);
      if (typeof right !== "number") return right;
      switch (op) {
        case "+":
          value += right;
          break;
        case "-":
          value -= right;
          break;
        case "*":
          value *= right;
          break;
        case "/":
          if (right === 0) return { kind: "error", message: "Cannot divide by zero" };
          value /= right;
          break;
        case "^":
          value **= right;
          if (Number.isNaN(value)) return { kind: "error", message: "Result is not a real number" };
          break;
      }
      if (!Number.isFinite(value)) return overflow;
    }
  }

  const value = expression(0);
  if (typeof value !== "number") return value;
  return index === tokens.length ? { kind: "math", value } : invalid;
}
