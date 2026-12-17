import { useMessages } from "./i18n/runtime.ts";
import { createHtmlSession } from "@pierre/words";
import { fromHtml } from "hast-util-from-html";
import { defaultSchema, sanitize, type Schema } from "hast-util-sanitize";
import { toJsxRuntime, type Components } from "hast-util-to-jsx-runtime";
import { Check, Copy } from "lucide-react";
import {
  Children,
  createContext,
  Fragment,
  lazy,
  Suspense,
  use,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { jsx, jsxs } from "react/jsx-runtime";
import { InlineCode, MessageText } from "./FileChip.tsx";

const HighlightedCode = lazy(() => import("./HighlightedCode.tsx"));
const Streaming = createContext(false);

const mathColor = /^(?:[a-z]+|#[\da-f]{3,8})$/i;
const mathText = [
  "x",
  "y",
  "dx",
  "dy",
  "fontSize",
  "fontFamily",
  "fontWeight",
  "fontStyle",
  "textAnchor",
];
const mathAttributes = {
  svg: [
    "width",
    "height",
    "viewBox",
    "ariaLabel",
    "fontFamily",
    [
      "style",
      "display:block;margin:1em auto;overflow:visible",
      /^display:inline;vertical-align:-?[\d.]+em;overflow:visible$/,
    ],
  ],
  g: ["fontSize", "transform", ["color", mathColor], ["fill", mathColor]],
  text: [...mathText, ["style", "white-space:pre"]],
  tspan: mathText,
  rect: ["x", "y", "width", "height"],
  path: ["d", "strokeWidth", ["fill", "none", "currentColor"], ["stroke", "currentColor"]],
} satisfies Schema["attributes"];
const tagNames = [...(defaultSchema.tagNames ?? []), ...Object.keys(mathAttributes)];

function CopyButton({
  value,
  children,
  code = false,
}: {
  value: string;
  children?: ReactNode;
  code?: boolean;
}) {
  const t = useMessages().threads;
  const [status, setStatus] = useState<"copied" | "copyFailed">();
  const feedback = status && t[status];
  const label = feedback || (code ? t.copyCode : children ? t.copyLink : t.copyMarkdown);
  return (
    <button
      type="button"
      className={
        code
          ? "toolbar"
          : children
            ? "text-mark underline underline-offset-2"
            : "icon mt-1 -ml-1 size-6"
      }
      aria-label={children ? undefined : label}
      title={children ? label + " · " + value : label}
      onBlur={() => setStatus(undefined)}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setStatus("copied");
        } catch {
          setStatus("copyFailed");
        }
      }}
    >
      {children ?? (status === "copied" ? <Check size={14} /> : <Copy size={14} />)}
      {code && (feedback || t.copy)}
    </button>
  );
}

function CodeFence({
  language,
  code,
  actions,
  children,
}: {
  language: string;
  code: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const t = useMessages().threads;
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-panel text-panel-ink">
      <div className="flex items-center gap-1 border-b border-line py-1 pr-1.5 pl-3 text-xs text-panel-muted">
        <span className="mr-auto truncate font-mono">{language || t.plainText}</span>
        {actions}
        <CopyButton code value={code} />
      </div>
      {children}
    </div>
  );
}

async function loadDiagram(code: string) {
  const { renderDiagram } = await import("./diagram.ts");
  return renderDiagram(code);
}

function MermaidDiagram({ code }: { code: string }) {
  const t = useMessages().threads;
  const preview = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [source, setSource] = useState(false);

  useEffect(() => {
    let active = true;
    void loadDiagram(code)
      .then((diagram) => {
        if (!active || !preview.current) return;
        preview.current.replaceChildren(diagram);
        setStatus("ready");
      })
      .catch(() => {
        if (active) setStatus("failed");
      });
    return () => {
      active = false;
    };
  }, [code]);

  return (
    <CodeFence
      language="mermaid"
      code={code}
      actions={
        status === "ready" && (
          <button type="button" className="toolbar" onClick={() => setSource(!source)}>
            {source ? t.diagram : t.source}
          </button>
        )
      }
    >
      <div className="reply-diagram" ref={preview} hidden={status !== "ready" || source} />
      {status === "failed" && <p className="px-3 pt-3 text-xs text-warning">{t.diagramError}</p>}
      {(status !== "ready" || source) && (
        <pre>
          <code>{code}</code>
        </pre>
      )}
    </CodeFence>
  );
}

const components: Partial<Components> = {
  code: ({ children }) => <InlineCode>{children}</InlineCode>,
  p: ({ children }) => (
    <p>
      {Children.map(children, (child) =>
        typeof child === "string" ? <MessageText text={child} /> : child,
      )}
    </p>
  ),
  svg: ({ children, style, width, height, viewBox, fontFamily, "aria-label": tex }) => {
    const display = style?.display === "block";
    return (
      <span
        className={display ? "reply-math block" : "reply-math inline-block"}
        style={display ? undefined : { verticalAlign: style?.verticalAlign }}
        dir="ltr"
        title={tex}
      >
        <svg
          role="img"
          aria-label={tex}
          width={width}
          height={height}
          viewBox={viewBox}
          fontFamily={fontFamily}
          fill="currentColor"
        >
          {children}
        </svg>
      </span>
    );
  },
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
    const incomplete = node?.properties.dataMarkdownIncomplete !== undefined;
    const diagram = language === "mermaid";
    if (diagram && !incomplete) return <MermaidDiagram key={code} code={code} />;
    return (
      <CodeFence language={language} code={code}>
        <pre>
          <code>
            {language && !diagram ? (
              <Suspense fallback={code}>
                <HighlightedCode
                  code={code}
                  language={language}
                  streaming={incomplete && use(Streaming)}
                />
              </Suspense>
            ) : (
              code
            )}
          </code>
        </pre>
      </CodeFence>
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

function blocks(html: string, offset: number) {
  const paragraph = /^<p>([^<&\0\r]+)<\/p>\n$/.exec(html);
  if (paragraph) {
    return [
      <Fragment key={offset}>
        <p>
          <MessageText text={paragraph[1] ?? ""} />
        </p>
      </Fragment>,
      <Fragment key={offset + html.length - 1}>
        <>{"\n"}</>
      </Fragment>,
    ];
  }
  const tree = sanitize(fromHtml(html, { fragment: true }), {
    tagNames,
    attributes: {
      ...mathAttributes,
      a: ["href"],
      code: [["className", /^language-[\w.+#-]+$/]],
      pre: ["dataMarkdownIncomplete"],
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
      const update = session.render(text, {
        incomplete: streaming,
        cjk: true,
        math: true,
        texDelimiters: true,
      });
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
          ? completed.concat(blocks(update.pending, update.stable.length))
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
      <Streaming value={streaming}>{render(text, streaming)}</Streaming>
      {!streaming && <CopyButton value={text} />}
    </div>
  );
}
