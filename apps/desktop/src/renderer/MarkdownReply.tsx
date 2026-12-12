import { createHtmlSession } from "@pierre/words/no-math";
import { fromHtml } from "hast-util-from-html";
import { sanitize } from "hast-util-sanitize";
import { toJsxRuntime, type Components } from "hast-util-to-jsx-runtime";
import { Check, Copy } from "lucide-react";
import { Fragment, lazy, Suspense, useState, type ReactElement, type ReactNode } from "react";
import { jsx, jsxs } from "react/jsx-runtime";

const HighlightedCode = lazy(() => import("./HighlightedCode.tsx"));

function CopyButton({
  value,
  children,
  code = false,
}: {
  value: string;
  children?: ReactNode;
  code?: boolean;
}) {
  const [status, setStatus] = useState("");
  const label = status || (code ? "Copy code" : children ? "Copy link" : "Copy Markdown");
  return (
    <button
      type="button"
      className={
        code
          ? "toolbar"
          : children
            ? "text-ember underline underline-offset-2"
            : "icon absolute -top-1 right-0 text-muted opacity-0 group-hover/reply:opacity-100 focus-visible:opacity-100"
      }
      aria-label={children ? undefined : label}
      title={children ? label + " · " + value : label}
      onBlur={() => setStatus("")}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setStatus("Copied");
        } catch {
          setStatus("Copy failed");
        }
      }}
    >
      {children ?? (status === "Copied" ? <Check size={14} /> : <Copy size={14} />)}
      {code && (status || "Copy")}
    </button>
  );
}

const components: Partial<Components> = {
  pre: ({ node, children }) => {
    const element = node?.children[0];
    if (element?.type !== "element" || element.tagName !== "code") return <pre>{children}</pre>;
    const classes = element.properties.className;
    const language = Array.isArray(classes)
      ? String(classes[0] ?? "")
          .slice("language-".length)
          .toLowerCase()
      : "";
    const source = element.children[0];
    const code = source?.type === "text" ? source.value : "";
    const streaming = node?.properties.dataMarkdownIncomplete !== undefined;
    return (
      <div className="overflow-hidden rounded-lg border border-line bg-panel">
        <div className="flex items-center justify-between border-b border-line py-1 pr-1.5 pl-3 text-xs text-muted">
          <span className="truncate font-mono">{language || "text"}</span>
          <CopyButton code value={code} />
        </div>
        <pre>
          <code>
            {language ? (
              <Suspense fallback={code}>
                <HighlightedCode code={code} language={language} streaming={streaming} />
              </Suspense>
            ) : (
              code
            )}
          </code>
        </pre>
      </div>
    );
  },
  a: ({ href, children }) =>
    href && /^https?:\/\//i.test(href) ? (
      <CopyButton value={href}>{children}</CopyButton>
    ) : (
      <>{children}</>
    ),
  img: ({ alt }) => <>{alt}</>,
  table: ({ children }) => (
    <div className="overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
};

function blocks(html: string, offset: number, streaming = false) {
  const tree = sanitize(fromHtml(html, { fragment: true }), {
    attributes: {
      a: ["href"],
      code: [["className", /^language-[\w.+#-]+$/]],
      pre: streaming ? ["dataMarkdownIncomplete"] : [],
      img: ["alt"],
      input: ["checked"],
      ol: ["start"],
      th: ["align"],
      td: ["align"],
    },
  });
  const nodes = tree.type === "root" ? tree.children : [tree];
  // Keep each block mounted when Words moves it from the pending tail to the completed prefix.
  return nodes.map((node) => (
    <Fragment key={offset + (node.position?.start.offset ?? 0)}>
      {toJsxRuntime(node, { Fragment, jsx, jsxs, components, passNode: true })}
    </Fragment>
  ));
}

export function createReplyRenderer() {
  const session = createHtmlSession();
  let completed: ReactElement[] = [];
  let revision = 0;
  return (text: string, streaming: boolean) => {
    try {
      const update = session.render(text, { incomplete: streaming, cjk: true });
      if (revision !== update.revision) {
        const reset = update.reset || revision + 1 !== update.revision;
        const html = reset ? update.stable : update.addition;
        const previous = reset ? [] : completed;
        completed = html
          ? previous.concat(blocks(html, update.stable.length - html.length))
          : previous;
        revision = update.revision;
      }
      if (completed.length || update.pending) {
        return update.pending
          ? completed.concat(blocks(update.pending, update.stable.length, streaming))
          : completed;
      }
    } catch {
      // Keep a malformed reply readable and rebuild its completed blocks on the next update.
      revision = 0;
    }
    return <p className="whitespace-pre-wrap">{text}</p>;
  };
}

export function MarkdownReply({ text, streaming }: { text: string; streaming: boolean }) {
  const [render] = useState(createReplyRenderer);
  return (
    <div className="reply-markdown">
      {render(text, streaming)}
      {!streaming && <CopyButton value={text} />}
    </div>
  );
}
