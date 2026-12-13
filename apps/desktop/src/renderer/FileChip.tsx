import { createFileTreeIconResolver, getBuiltInSpriteSheet } from "@pierre/trees";
import type { ReactNode } from "react";

const icons = createFileTreeIconResolver("complete");
const sprite = { __html: getBuiltInSpriteSheet("complete") };

export function FileIconSprite() {
  return <div hidden dangerouslySetInnerHTML={sprite} />;
}

function fileIcon(path: string) {
  return icons.resolveIcon("file-tree-icon-file", path.replaceAll("\\", "/"));
}

export function FileChip({ children }: { children: string }) {
  return (
    <code className="inline-block max-w-full shrink-0 rounded bg-current/10 px-1 align-baseline wrap-anywhere">
      <svg aria-hidden="true" className="mr-1 inline size-[1.1em] align-[-0.2em]">
        <use href={"#" + fileIcon(children).name} />
      </svg>
      {children}
    </code>
  );
}

function fileMatches(text: string) {
  const paths =
    /(?<=^|[\s(`'"[])(?:[a-z]:)?[\p{L}\p{N}_.\\/-]*\.[\w-]+(?=$|[\s)`'"\],;:!?]|\.(?=\s|$))/giu;
  return Array.from(text.matchAll(paths)).filter(
    ([path]) =>
      !/^console\.log$/i.test(path) &&
      (/\.(?:luau?|rbxlx?|rbxmx?|toml)$/i.test(path) || fileIcon(path).token !== "default"),
  );
}

export function InlineCode({ children }: { children: ReactNode }) {
  return typeof children === "string" && fileMatches(children)[0]?.[0] === children ? (
    <FileChip>{children}</FileChip>
  ) : (
    <code>{children}</code>
  );
}

export function MessageText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let start = 0;
  for (const match of fileMatches(text)) {
    parts.push(text.slice(start, match.index), <FileChip key={match.index}>{match[0]}</FileChip>);
    start = match.index + match[0].length;
  }
  return [...parts, text.slice(start)];
}

export function DraftFiles({ text }: { text: string }) {
  const files = new Set(fileMatches(text).map(([path]) => path));
  if (!files.size) return null;
  return (
    <div className="draft-files col-span-full flex min-w-0 gap-1.5 overflow-x-auto px-1.5 text-panel-ink">
      {Array.from(files, (path) => (
        <FileChip key={path}>{path}</FileChip>
      ))}
    </div>
  );
}
