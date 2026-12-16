import { DictionaryWords } from "@hephaistos/contracts";
import * as Atom from "effect/reactivity/Atom";
import { readWorkspaceValue } from "../workspaceStorage.ts";

const key = "dictionary-words-v1";
export const maxWordLength = 64;
export const maxWords = 500;

let words: readonly string[] = readWorkspaceValue(key, DictionaryWords) ?? [];
const listeners = new Set<() => void>();

function save(next: readonly string[]) {
  window.localStorage.setItem(key, JSON.stringify(next));
  words = next;
  for (const listener of listeners) listener();
}

export const dictionaryWordsAtom = Atom.make((get) => {
  const update = () => get.setSelf(words);
  listeners.add(update);
  get.addFinalizer(() => listeners.delete(update));
  return words;
});

export function addDictionaryWords(text: string) {
  const next = [...words];
  const tooLong: string[] = [];
  const overLimit: string[] = [];
  for (const word of text.split(/[,\n]/).map((part) => part.trim())) {
    if (!word) continue;
    const saved = next.findIndex((existing) => existing.toLowerCase() === word.toLowerCase());
    if (saved >= 0) next[saved] = word;
    else if (word.length > maxWordLength) tooLong.push(word);
    else if (next.length >= maxWords) overLimit.push(word);
    else next.push(word);
  }
  if (next.some((word, index) => word !== words[index])) save(next);
  return { tooLong, overLimit };
}

export function removeDictionaryWord(word: string) {
  if (words.includes(word)) save(words.filter((existing) => existing !== word));
}
