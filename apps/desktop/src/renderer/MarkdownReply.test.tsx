import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { expect, it } from "vitest";

import { createReplyRenderer, MarkdownReply } from "./MarkdownReply.tsx";
import { createCodeRenderer } from "./HighlightedCode.tsx";
import { DraftFiles, FileIconSprite, MessageText } from "./FileChip.tsx";

it("uses the matching Trees artwork for filenames in replies without changing code samples", () => {
  const text =
    "Edit src/main.ts.\n\nCheck `package.json` and logo.png with `console.log`.\n\n~~~\nlogo.png\n~~~";
  const html = renderToStaticMarkup(createReplyRenderer()(text, false));
  const sprite = renderToStaticMarkup(<FileIconSprite />);
  const icons = Array.from(html.matchAll(/<use href="#([^"]+)"/g), (match) => match[1]);
  expect(icons).toEqual([
    "file-tree-builtin-typescript",
    "file-tree-builtin-npm",
    "file-tree-builtin-image",
  ]);
  for (const id of icons) expect(sprite).toContain('id="' + id + '"');
  expect(html).toContain("<code>console.log</code>");
  expect(codeText(html)).toBe("logo.png\n");
});

it("keeps every filename in sent text and shows each file once in the draft", () => {
  const text =
    "Fix (src\\main.ts), src\\main.ts and Map.luau. Keep player.Name and https://example.com/a.ts";
  const sent = renderToStaticMarkup(<MessageText text={text} />);
  expect(sent.replaceAll(/<[^>]+>/g, "")).toBe(text);
  expect(sent.match(/<use /g)).toHaveLength(3);
  const draft = renderToStaticMarkup(<DraftFiles text={text} />);
  expect(draft.replaceAll(/<[^>]+>/g, "")).toBe("src\\main.tsMap.luau");
  expect(draft.match(/<use /g)).toHaveLength(2);
  expect(renderToStaticMarkup(<DraftFiles text="Check player.Name" />)).toBe("");
});

function codeText(html: string) {
  return html.match(/<pre><code>([\s\S]*?)<\/code><\/pre>/)?.[1]?.replaceAll(/<[^>]+>/g, "");
}

async function highlighted(node: ReactNode) {
  const stream = await renderToReadableStream(node);
  await stream.allReady;
  return new Response(stream).text();
}

it("keeps plain paragraphs intact as a reply grows into formatted text", () => {
  const render = createReplyRenderer();
  const stream = (text: string) => renderToStaticMarkup(render(text, true));
  expect(stream("First")).toBe("<p>First</p>\n");
  expect(stream("First\n\nCafé ☕")).toBe("<p>First</p>\n<p>Café ☕</p>\n");
  const start = "First\n\nCafé ☕\n\nUse";
  expect(stream(start)).toBe("<p>First</p>\n<p>Café ☕</p>\n<p>Use</p>\n");
  const comparison = start + " A & B";
  expect(stream(comparison)).toBe("<p>First</p>\n<p>Café ☕</p>\n<p>Use A &amp; B</p>\n");
  expect(stream(comparison + " **together**")).toBe(
    "<p>First</p>\n<p>Café ☕</p>\n<p>Use A &amp; B <strong>together</strong></p>\n",
  );
});

it("renders split emphasis, a growing fence and later text in the same reply", async () => {
  const render = createReplyRenderer();
  const stream = (text: string) => highlighted(render(text, true));
  expect(await stream("## Build\n\n**Sync")).toContain("<strong>Sync</strong>");
  const start = "## Build\n\n**Synced**\n\n~~~luau\nlocal x";
  expect(codeText(await stream(start))).toBe("local x\n");
  expect(await stream(start)).toContain('<span style="color:');
  const more = start + " = 1\n~~~\n\nDone";
  const html = await stream(more);
  expect(html).toContain("<h2>Build</h2>");
  expect(codeText(html)).toBe("local x = 1\n");
  expect(html).toContain("Copy code");
  expect(html).toContain("<p>Done</p>");
  expect(await stream(more)).toBe(html);
  expect(await stream(more + ".")).toBe(html.replace("Done", "Done."));
  expect(await highlighted(render(more, false))).toBe(html);
});

it("keeps the original source and multiline colors across edits, closure and a new fence", () => {
  const render = createCodeRenderer();
  for (const [lang, text] of [
    ["luau", "local n = 1\n--[[\nnotes\n]]\nreturn n + 2\n"],
    ["ts", "const n: number = 2;\n\nconsole.log(n);\n"],
  ] as const) {
    for (let i = 1; i < text.length; i++) {
      const partial = text.slice(0, i) + "\n";
      const streamed = renderToStaticMarkup(render(partial, lang, true));
      expect(streamed.replaceAll(/<[^>]+>/g, "")).toBe(partial);
      expect(streamed).toBe(renderToStaticMarkup(createCodeRenderer()(partial, lang, false)));
    }
    const closed = renderToStaticMarkup(render(text, lang, false));
    const colors = [...closed.matchAll(/color:light-dark\((#[a-f0-9]+), (#[a-f0-9]+)\)/g)];
    expect(new Set(colors.map((match) => match[1])).size).toBeGreaterThan(2);
    expect(new Set(colors.map((match) => match[2])).size).toBeGreaterThan(2);
  }
});

it.each(["", "unknown-language", "Luau", "TSX"])(
  "safely renders a '%s' code fence",
  async (lang) => {
    const render = createReplyRenderer();
    const html = await highlighted(render("~~~" + lang + "\n<script>\n~~~", false));
    expect(codeText(html)).toBe("&lt;script&gt;\n");
    expect(html.includes('<span style="color:')).toBe(lang === "Luau" || lang === "TSX");
  },
);

it("removes provisional formatting on stop and matches a reopened reply", () => {
  const render = createReplyRenderer();
  const text = "First\n\n**unfinished";
  expect(renderToStaticMarkup(render(text, true))).toContain("<strong>unfinished</strong>");
  const final = renderToStaticMarkup(render(text, false));
  expect(final).toContain("<p>**unfinished</p>");
  expect(renderToStaticMarkup(createReplyRenderer()(text, false))).toBe(final);
});

it.each(["```mermaid", "~~~Mermaid"])(
  "waits for the closing %s fence before previewing",
  (opening) => {
    const render = createReplyRenderer();
    const source = "flowchart LR\nA --> B";
    const start = opening + "\n" + source;
    for (const partial of [start, start + "\n" + opening.slice(0, 2)]) {
      const html = renderToStaticMarkup(render(partial, true));
      expect(html).not.toContain("reply-diagram");
      expect(codeText(html)).toContain("A --&gt; B");
    }
    const closed = start + "\n" + opening.slice(0, 3);
    expect(renderToStaticMarkup(render(closed, true))).toContain("reply-diagram");
    const text = closed + "\n\n**After**";
    const html = renderToStaticMarkup(render(text, true));
    expect(html.match(/reply-diagram/g)).toHaveLength(1);
    expect(html).toContain("<strong>After</strong>");
    expect(html).toBe(renderToStaticMarkup(createReplyRenderer()(text, false)));
  },
);

it("keeps an interrupted diagram as plain source after stopping and reopening", () => {
  const render = createReplyRenderer();
  const text = "~~~mermaid\nflowchart LR\nA --> B";
  render(text, true);
  const saved = renderToStaticMarkup(render(text, false));
  expect(saved).toBe(renderToStaticMarkup(createReplyRenderer()(text, false)));
  expect(saved).not.toContain("reply-diagram");
  expect(saved).toContain("Copy code");
  expect(codeText(saved)).toBe("flowchart LR\nA --&gt; B\n");
});

it("revisits completed blocks when a link definition arrives later", () => {
  const render = createReplyRenderer();
  const first = "[Read][guide]\n\nMore text";
  expect(renderToStaticMarkup(render(first, true))).toContain("[Read][guide]");
  const html = renderToStaticMarkup(render(first + "\n\n[guide]: https://example.org/", true));
  expect(html).toContain("https://example.org/");
  expect(html).not.toContain("[guide]");
});

it("keeps lists, task boxes, tables and inline code in saved replies", () => {
  const text = "- [x] Run `build`\n\n| Part | Count |\n| --- | ---: |\n| Brick | 1 |";
  const html = renderToStaticMarkup(<MarkdownReply text={text} streaming={false} />);
  expect(html).toContain("<ul>");
  expect(html).toContain("disabled");
  expect(html).toContain("checked");
  expect(html).toContain("<code>build</code>");
  expect(html).toContain("<table>");
  expect(html).toContain('<td style="text-align:right">1</td>');
  expect(html).toContain("Copy Markdown");
});

it("keeps untrusted replies inert during and after streaming", () => {
  const render = createReplyRenderer();
  const text =
    'Hi <script>alert(1)</script> <img onerror="bad">\n\n[open](javascript:alert) ![alt](https://example.org/pixel)\n\n`<iframe>`';
  for (const streaming of [true, false]) {
    const html = renderToStaticMarkup(render(text, streaming));
    expect(html).not.toMatch(/<script|<iframe|onerror|<img|javascript:|example\.org/);
    expect(html).toContain("open alt");
    expect(html).toContain("&lt;iframe&gt;");
  }
});

it.each([
  ["$x^2$", "inline-block"],
  ["\\(x^2\\)", "inline-block"],
  ["$$x^2$$", "block"],
  ["\\[\nx^2\n\\]", "block"],
  ["```math\nx^2\n```", "block"],
])("renders %s while streaming and after reopening", (formula, layout) => {
  const render = createReplyRenderer();
  const text = "Before\n\n" + formula + "\n\n**After**";
  for (let i = 1; i < text.length; i++) render(text.slice(0, i), true);
  const html = renderToStaticMarkup(render(text, true));
  expect(html).toContain('class="reply-math ' + layout + '"');
  expect(html).toContain('role="img" aria-label="x^2');
  expect(html).toContain('viewBox="');
  expect(html).toContain("<strong>After</strong>");
  expect(renderToStaticMarkup(render(text, false))).toBe(html);
  expect(renderToStaticMarkup(createReplyRenderer()(text, false))).toBe(html);
});

it("preserves fraction bars, radical strokes and inline baselines", () => {
  const text = "Use $\\frac{1}{\\sqrt{x}}$ here.";
  const html = renderToStaticMarkup(createReplyRenderer()(text, false));
  expect(html).toContain("vertical-align:");
  expect(html).toContain("<rect");
  expect(html).toContain('stroke="currentColor"');
  expect(html).toContain('font-size="1000"');
});

it("leaves prices, unfinished inline math and example code readable", async () => {
  const text = "Pay $5 or $10. `$x$` and `\\(x\\)`\n\n~~~text\n\\[x\\] $$x$$\n~~~\n\nUse $y^2";
  const render = createReplyRenderer();
  const replies = await Promise.all([
    highlighted(render(text, true)),
    highlighted(render(text, false)),
  ]);
  for (const html of replies) {
    expect(html).not.toContain("reply-math");
    expect(html).toContain("Pay $5 or $10.");
    expect(html).toContain("<code>$x$</code>");
    expect(html).toContain("<code>\\(x\\)</code>");
    expect(codeText(html)).toBe("\\[x\\] $$x$$\n");
    expect(html).toContain("Use $y^2");
  }
});

it("keeps raw SVG and external paint references out of formulas", () => {
  const text =
    '<svg onload="bad"><use href="https://example.org"/></svg>\n\n' +
    "~~~math\n\\color{url(https://example.org)} x\n~~~\n\n$\\text{<script>}$";
  const html = renderToStaticMarkup(createReplyRenderer()(text, false));
  expect(html.match(/<svg /g)).toHaveLength(2);
  expect(html).not.toMatch(/<script|<use|onload=|href=|(?:fill|stroke|style)="[^"]*url\(/);
  expect(html).toContain("&lt;script&gt;");
});
