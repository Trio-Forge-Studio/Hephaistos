export function worktreeSlug(title: string) {
  const limit = 32;
  const words =
    title
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) ?? [];
  let slug = "";
  for (const word of words) {
    const next = slug ? slug + "-" + word : word;
    if (Array.from(next).length > limit) {
      if (!slug) slug = Array.from(word).slice(0, limit).join("");
      break;
    }
    slug = next;
  }
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/u.test(slug)) slug = "thread-" + slug;
  return slug || "thread";
}
