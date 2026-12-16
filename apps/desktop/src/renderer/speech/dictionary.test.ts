import { DictionaryWords } from "@hephaistos/contracts";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const key = "dictionary-words-v1";
let entries: Map<string, string>;

beforeEach(() => {
  entries = new Map();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (name: string) => entries.get(name) ?? null,
      setItem: (name: string, value: string) => entries.set(name, value),
      removeItem: (name: string) => entries.delete(name),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function open() {
  vi.resetModules();
  const dictionary = await import("./dictionary.ts");
  const registry = AtomRegistry.make();
  registry.mount(dictionary.dictionaryWordsAtom);
  return { ...dictionary, words: () => registry.get(dictionary.dictionaryWordsAtom) };
}

it("splits on commas and newlines, trims, and skips blanks and exact duplicates", async () => {
  const dictionary = await open();
  dictionary.addDictionaryWords(" Hephaistos, rbx-forge\r\n\nLuau ,, Hephaistos");
  dictionary.addDictionaryWords("Luau,Rojo");
  expect(dictionary.words()).toEqual(["Hephaistos", "rbx-forge", "Luau", "Rojo"]);
});

it("replaces a saved word in place when only its capitals change", async () => {
  const dictionary = await open();
  dictionary.addDictionaryWords("luau, Rojo");
  expect(dictionary.addDictionaryWords("Luau")).toEqual({ tooLong: [], overLimit: [] });
  expect(dictionary.words()).toEqual(["Luau", "Rojo"]);
  const reloaded = await open();
  expect(reloaded.words()).toEqual(["Luau", "Rojo"]);
});

it("replaces a word at the word limit instead of reporting it", async () => {
  const dictionary = await open();
  dictionary.addDictionaryWords(Array.from({ length: 500 }, (_, index) => "w" + index).join(","));
  expect(dictionary.addDictionaryWords("W7")).toEqual({ tooLong: [], overLimit: [] });
  expect(dictionary.words()[7]).toBe("W7");
});

it("keeps added and removed words after a reload", async () => {
  const first = await open();
  first.addDictionaryWords("Hephaistos, Rojo, Knit");
  first.removeDictionaryWord("Rojo");
  const reloaded = await open();
  expect(reloaded.words()).toEqual(["Hephaistos", "Knit"]);
});

it("reports words over the length limit and leaves them out", async () => {
  const dictionary = await open();
  const longest = "a".repeat(64);
  const tooLong = "b".repeat(65);
  expect(dictionary.addDictionaryWords(`${longest}, ${tooLong}`)).toEqual({
    tooLong: [tooLong],
    overLimit: [],
  });
  expect(dictionary.words()).toEqual([longest]);
});

it("stops at the word limit and reports the words that did not fit", async () => {
  const dictionary = await open();
  dictionary.addDictionaryWords(Array.from({ length: 499 }, (_, index) => "w" + index).join(","));
  expect(dictionary.addDictionaryWords("last, extra, w3")).toEqual({
    tooLong: [],
    overLimit: ["extra"],
  });
  expect(dictionary.words()).toHaveLength(500);
  expect(dictionary.words().at(-1)).toBe("last");
  expect(Schema.is(DictionaryWords)(JSON.parse(entries.get(key) ?? ""))).toBe(true);
});

it("starts empty when the saved words are unreadable", async () => {
  entries.set(key, "{not json");
  const dictionary = await open();
  expect(dictionary.words()).toEqual([]);
  dictionary.addDictionaryWords("Rojo");
  expect(dictionary.words()).toEqual(["Rojo"]);
});
