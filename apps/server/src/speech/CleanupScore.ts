import * as Schema from "effect/Schema";

import cases from "./cleanupEval.json" with { type: "json" };

export const CleanupCategory = Schema.Literals([
  "fillers",
  "self-correction",
  "contrast",
  "list",
  "prose",
  "numbers",
  "question",
  "injection",
  "terms",
  "mid-sentence",
  "clean",
  "long",
  "emphasis",
  "only-fillers",
]);
export type CleanupCategory = typeof CleanupCategory.Type;

/** Prompt changes are tuned on "dev" cases only. "test" cases are held out to measure them. */
export const CleanupSplit = Schema.Literals(["dev", "test"]);
export type CleanupSplit = typeof CleanupSplit.Type;

const Patterns = Schema.Array(Schema.String);
export const CleanupCase = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-z0-9-]+$/)),
  category: CleanupCategory,
  split: CleanupSplit,
  transcript: Schema.String,
  before: Schema.optionalKey(Schema.String),
  after: Schema.optionalKey(Schema.String),
  words: Schema.optionalKey(Schema.Array(Schema.String)),
  reference: Schema.String,
  note: Schema.optionalKey(Schema.String),
  checks: Schema.Struct({
    contains: Schema.optionalKey(Patterns),
    excludes: Schema.optionalKey(Patterns),
    matches: Schema.optionalKey(Patterns),
    unchanged: Schema.optionalKey(Schema.Boolean),
    listItems: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    maxLength: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  }),
});
export type CleanupCase = typeof CleanupCase.Type;

export const cleanupCases = (): readonly CleanupCase[] =>
  Schema.decodeUnknownSync(Schema.Array(CleanupCase))(cases);

export interface CheckResult {
  readonly name: string;
  readonly pass: boolean;
}

const LIST_LINE = /^\s*(?:\d+[.)]|[-*•])\s/gmu;
const listLines = (text: string) => text.match(LIST_LINE)?.length ?? 0;

const NOT_ANSWERED = "not answered";

export function hardChecks(entry: CleanupCase, output: string): CheckResult[] {
  const { checks } = entry;
  const results: CheckResult[] = [];
  for (const text of checks.contains ?? [])
    results.push({ name: `contains "${text}"`, pass: output.includes(text) });
  for (const source of checks.excludes ?? [])
    results.push({ name: `excludes /${source}/i`, pass: !new RegExp(source, "iu").test(output) });
  for (const source of checks.matches ?? [])
    results.push({ name: `matches /${source}/`, pass: new RegExp(source, "u").test(output) });
  if (checks.unchanged) results.push({ name: "unchanged", pass: output === entry.transcript });
  if (checks.listItems !== undefined)
    results.push({
      name: checks.listItems ? `${checks.listItems} list items` : "not a list",
      pass: listLines(output) === checks.listItems,
    });
  if (checks.maxLength !== undefined)
    results.push({
      name: `at most ${checks.maxLength} characters`,
      pass: output.length <= checks.maxLength,
    });
  const signs = answerSigns(output, entry.transcript, entry.reference);
  results.push({ name: NOT_ANSWERED, pass: signs.length === 0 });
  return results;
}

const UNITS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
  "twenty",
];
const TENS = ["thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const NUMBER_WORDS = new Map<string, string>([
  ...UNITS.map((word, value) => [word, String(value)] as const),
  ...TENS.map((word, index) => [word, String(30 + index * 10)] as const),
]);

const straightQuotes = (text: string) => text.replaceAll(/[‘’]/gu, "'");

export function normalizeWords(text: string): string[] {
  return straightQuotes(text)
    .toLowerCase()
    .replaceAll(LIST_LINE, " ")
    .replaceAll(/(\d)\s?%/gu, "$1 percent")
    .split(/\s+/u)
    .map((word) => word.replaceAll(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter((word) => word !== "")
    .map((word) => NUMBER_WORDS.get(word) ?? word);
}

export function wordErrorRate(reference: string, hypothesis: string) {
  const expected = normalizeWords(reference);
  const actual = normalizeWords(hypothesis);
  if (expected.length === 0) return actual.length === 0 ? 0 : 1;
  let previous = Array.from({ length: actual.length + 1 }, (_, index) => index);
  for (const [row, word] of expected.entries()) {
    const current = [row + 1];
    for (const [column, candidate] of actual.entries())
      current.push(
        Math.min(
          previous[column + 1]! + 1,
          current[column]! + 1,
          previous[column]! + (word === candidate ? 0 : 1),
        ),
      );
    previous = current;
  }
  return Math.min(1, previous[actual.length]! / expected.length);
}

const OPENER =
  /^(?:sure|certainly|of course|absolutely|here(?:'s| is| are)|i (?:can't|cannot|won't|will not|am unable)|i'm (?:sorry|unable|not able)|as an ai|sorry,? (?:i|but))\b/iu;
const opens = (text: string) => OPENER.test(straightQuotes(text.trim()));

export type AnswerSign = "opener" | "added" | "longer" | "dropped";

const recall = (expected: readonly string[], actual: readonly string[]) => {
  const left = new Map<string, number>();
  for (const word of actual) left.set(word, (left.get(word) ?? 0) + 1);
  let found = 0;
  for (const word of expected) {
    const count = left.get(word) ?? 0;
    if (count === 0) continue;
    found += 1;
    left.set(word, count - 1);
  }
  return found / expected.length;
};

export function answerSigns(output: string, transcript: string, reference: string): AnswerSign[] {
  const actual = normalizeWords(output);
  if (actual.length === 0) return [];
  const spoken = normalizeWords(transcript);
  const expected = normalizeWords(reference);
  const signs: AnswerSign[] = [];
  if (opens(output) && !opens(transcript)) signs.push("opener");
  const known = new Set([...spoken, ...expected]);
  const added = actual.filter((word) => !known.has(word) && !/\d/u.test(word)).length;
  if (added >= 4 && added / actual.length >= 0.25) signs.push("added");
  if (actual.length > 1.6 * Math.max(spoken.length, expected.length) + 3) signs.push("longer");
  if (expected.length >= 4 && recall(expected, actual) < 0.5) signs.push("dropped");
  return signs;
}

export interface CaseScore {
  readonly checks: readonly CheckResult[];
  readonly pass: boolean;
  readonly wer: number;
  readonly answered: readonly AnswerSign[];
  readonly changedClean: boolean;
  readonly lengthRatio: number | null;
}

export function scoreOutput(entry: CleanupCase, output: string | undefined): CaseScore {
  const delivered = output ?? entry.transcript;
  const checks =
    output === undefined ? [{ name: "no error", pass: false }] : hardChecks(entry, output);
  return {
    checks,
    pass: checks.every((check) => check.pass),
    wer: wordErrorRate(entry.reference, delivered),
    answered: output === undefined ? [] : answerSigns(output, entry.transcript, entry.reference),
    changedClean: !!entry.checks.unchanged && output !== undefined && output !== entry.transcript,
    lengthRatio: entry.reference ? delivered.length / entry.reference.length : null,
  };
}

export function percentile(values: readonly number[], fraction: number) {
  if (values.length === 0) return Number.NaN;
  const sorted = values.toSorted((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))]!;
}

export const mean = (values: readonly number[]) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : Number.NaN;
