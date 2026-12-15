export const BASE_WORDS: readonly string[] = [
  "Luau",
  "Roblox",
  "Robux",
  "Rojo",
  "rbx-forge",
  "roblox-ts",
  "Hephaistos",
  "playtest",
  "obby",
  "ModuleScript",
  "LocalScript",
  "RemoteEvent",
  "RemoteFunction",
  "BindableEvent",
  "ReplicatedStorage",
  "ServerScriptService",
  "ServerStorage",
  "StarterPlayer",
  "StarterGui",
  "PlayerGui",
  "DataStore",
  "ProfileStore",
  "TweenService",
  "RunService",
  "UserInputService",
  "MarketplaceService",
  "HttpService",
  "CFrame",
];

export const vocabularyFor = (userWords: readonly string[]): readonly string[] => {
  const seen = new Set<string>();
  return [...userWords, ...BASE_WORDS].flatMap((raw) => {
    const word = raw.trim();
    const folded = word.toLowerCase();
    if (word === "" || seen.has(folded)) return [];
    seen.add(folded);
    return [word];
  });
};

const MAX_RUN = 3;
const MAX_SOUND_EDITS = 1;
const letterEdits = (length: number) => (length < 7 ? 0 : Math.floor(length / 4));
const GLUED_PREFIXES = [
  "and",
  "at",
  "by",
  "for",
  "from",
  "in",
  "into",
  "of",
  "on",
  "the",
  "to",
  "with",
];

type Entry = {
  readonly word: string;
  readonly key: string;
  readonly parts: number;
  readonly spoken: string;
  readonly sound: string;
};

type Word = {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly sentenceStart: boolean;
  readonly joinsNext: boolean;
};

const keyOf = (text: string) => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, "");

const spokenOf = (key: string) =>
  key
    .replaceAll("ph", "f")
    .replaceAll("ck", "k")
    .replaceAll(/c(?=[eiy])/g, "s")
    .replaceAll(/[cq]/g, "k")
    .replaceAll("x", "ks")
    .replaceAll("z", "s");

const soundOf = (spoken: string) =>
  spoken.replaceAll(/[aeiouy]+/g, "a").replaceAll(/(.)\1+/g, "$1");

const entryOf = (word: string): Entry => {
  const key = keyOf(word);
  const spoken = spokenOf(key);
  const parts = word.split(/[\s-]+/u).filter((part) => part !== "").length;
  return { word, key, parts, spoken, sound: soundOf(spoken) };
};

const BASE_KEYS = new Set(BASE_WORDS.map(keyOf));

const isShortUserWord = (entry: Entry) =>
  !BASE_KEYS.has(entry.key) && entry.key.length >= 4 && entry.key.length <= 6;

const editDistance = (left: string, right: string) => {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 0; row < left.length; row += 1) {
    const current = [row + 1];
    for (let column = 0; column < right.length; column += 1)
      current.push(
        Math.min(
          previous[column + 1]! + 1,
          current[column]! + 1,
          previous[column]! + (left[row] === right[column] ? 0 : 1),
        ),
      );
    previous = current;
  }
  return previous[right.length]!;
};

const WORD = /^([("'“‘[{]*)([\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*)([)"'”’\]}.,;:!?…]*)$/u;
const SENTENCE_END = /[.!?…]["'”’)\]]*$/u;
const SPACES = /^[^\S\r\n]+$/u;

const wordsOf = (text: string): readonly Word[] => {
  const chunks = [...text.matchAll(/\S+/gu)];
  return chunks.flatMap((chunk, index) => {
    const [, lead = "", core = "", trail = ""] = WORD.exec(chunk[0]) ?? [];
    if (core === "") return [];
    const start = chunk.index + lead.length;
    const end = start + core.length;
    const next = chunks[index + 1];
    const previous = chunks[index - 1];
    return [
      {
        start,
        end,
        text: core,
        sentenceStart: previous === undefined || SENTENCE_END.test(previous[0]),
        joinsNext:
          trail === "" &&
          next !== undefined &&
          SPACES.test(text.slice(end, next.index)) &&
          WORD.exec(next[0])?.[1] === "",
      },
    ];
  });
};

const capitalized = (text: string) => /^\p{Lu}/u.test(text);

const misheardPrefix = (prefix: string) => {
  if (prefix.length < 3) return undefined;
  const meant = GLUED_PREFIXES.filter(
    (glued) => glued.length >= 3 && editDistance(prefix, glued) === 1,
  );
  return meant.length === 1 ? meant[0] : undefined;
};

const looksLikeName = (word: Word) =>
  /\p{Lu}/u.test(word.sentenceStart ? word.text.slice(1) : word.text);

const fits = (entry: Entry, run: readonly Word[]) =>
  run.length === 1 ||
  entry.parts === run.length ||
  (entry.parts === 1 && run.every((word) => capitalized(word.text)));

const formsOf = (run: readonly Word[]) => {
  const key = keyOf(run.map((word) => word.text).join(""));
  const suffix = /['’]?s$/iu.exec(run.at(-1)?.text ?? "")?.[0];
  return suffix === undefined || key.length < 2
    ? [{ key, suffix: "" }]
    : [
        { key, suffix: "" },
        { key: key.slice(0, -1), suffix },
      ];
};

const spell = (entry: Entry, first: Word) =>
  first.sentenceStart && capitalized(first.text)
    ? entry.word.charAt(0).toUpperCase() + entry.word.slice(1)
    : entry.word;

const onlyCapitalizes = (entry: Entry, run: readonly Word[], rewrite: string) => {
  const heard = run.map((word) => word.text).join(" ");
  return (
    !BASE_KEYS.has(entry.key) &&
    !/\p{Lu}/u.test(heard) &&
    !/[^\s-]\p{Lu}/u.test(rewrite) &&
    rewrite.toLowerCase() === heard
  );
};

export const correctSpelling = (text: string, words: readonly string[]): string => {
  const entries = words.map(entryOf).filter((entry) => entry.key.length >= 2);
  const exact = new Map<string, Entry>();
  for (const entry of entries) if (!exact.has(entry.key)) exact.set(entry.key, entry);

  const near = (key: string) => {
    const spoken = spokenOf(key);
    const sound = soundOf(spoken);
    let best: { readonly entry: Entry; readonly edits: number } | undefined;
    for (const entry of entries) {
      const budget =
        letterEdits(Math.min(spoken.length, entry.spoken.length)) ||
        (isShortUserWord(entry) && sound === entry.sound ? 1 : 0);
      if (
        entry.sound[0] !== sound[0] ||
        Math.abs(spoken.length - entry.spoken.length) > budget ||
        editDistance(sound, entry.sound) > MAX_SOUND_EDITS
      )
        continue;
      const edits = editDistance(spoken, entry.spoken);
      if (edits <= budget && (best === undefined || edits < best.edits)) best = { entry, edits };
    }
    return best?.entry;
  };

  const unglue = (word: Word) => {
    if (!/^[\p{L}\p{N}]+$/u.test(word.text)) return undefined;
    const key = keyOf(word.text);
    for (let split = 1; split < key.length; split += 1) {
      const entry = exact.get(key.slice(split));
      if (entry === undefined || !BASE_KEYS.has(entry.key)) continue;
      const glued = word.text.slice(0, split);
      if (GLUED_PREFIXES.includes(glued.toLowerCase())) return `${glued} ${entry.word}`;
      const meant = misheardPrefix(glued.toLowerCase());
      if (meant !== undefined)
        return `${capitalized(glued) ? meant.charAt(0).toUpperCase() + meant.slice(1) : meant} ${entry.word}`;
    }
    return undefined;
  };

  const fixAt = (found: readonly Word[], index: number) => {
    for (let count = MAX_RUN; count >= 1; count -= 1) {
      const run = found.slice(index, index + count);
      if (run.length < count || run.slice(0, -1).some((word) => !word.joinsNext)) continue;
      for (const { key, suffix } of formsOf(run)) {
        const entry = exact.get(key);
        if (entry === undefined || !fits(entry, run)) continue;
        const rewrite = spell(entry, run[0]!) + suffix;
        if (!onlyCapitalizes(entry, run, rewrite)) return { count, text: rewrite };
      }
    }
    const word = found[index]!;
    if (looksLikeName(word))
      for (const { key, suffix } of formsOf([word])) {
        const entry = near(key);
        if (entry) return { count: 1, text: spell(entry, word) + suffix };
      }
    const split = unglue(word);
    return split === undefined ? undefined : { count: 1, text: split };
  };

  const found = wordsOf(text);
  let output = "";
  let cursor = 0;
  for (let index = 0; index < found.length;) {
    const fix = fixAt(found, index);
    if (fix === undefined) {
      index += 1;
      continue;
    }
    output += text.slice(cursor, found[index]!.start) + fix.text;
    cursor = found[index + fix.count - 1]!.end;
    index += fix.count;
  }
  return output + text.slice(cursor);
};
