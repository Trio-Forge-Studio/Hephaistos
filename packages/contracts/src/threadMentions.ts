export interface Mentionable {
  readonly id: string;
  readonly title: string;
}

export interface ThreadMention<T extends Mentionable> {
  readonly index: number;
  readonly length: number;
  readonly threads: readonly T[];
}

const boundary = /[\p{L}\p{N}_]/u;

export function threadMentions<T extends Mentionable>(
  text: string,
  threads: readonly T[],
): ThreadMention<T>[] {
  const byTitle = Map.groupBy(
    threads.filter((thread) => thread.title.trim()),
    (thread) => thread.title,
  );
  const titles = [...byTitle.keys()].toSorted((a, b) => b.length - a.length);
  const mentions: ThreadMention<T>[] = [];
  for (let index = text.indexOf("@"); index !== -1; index = text.indexOf("@", index + 1)) {
    if (index > 0 && !/[\s([{"'`]/u.test(text[index - 1]!)) continue;
    const title = titles.find(
      (candidate) =>
        text.startsWith(candidate, index + 1) &&
        !boundary.test(text[index + 1 + candidate.length] ?? ""),
    );
    if (!title) continue;
    mentions.push({ index, length: title.length + 1, threads: byTitle.get(title)! });
    index += title.length;
  }
  return mentions;
}
