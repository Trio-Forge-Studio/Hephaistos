import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { expect, it } from "vitest";

import { createReplyRenderer, MarkdownReply } from "./MarkdownReply.tsx";
import { createCodeRenderer } from "./HighlightedCode.tsx";

function codeText(html: string) {
  return html.match(/<pre><code>([\s\S]*?)<\/code><\/pre>/)?.[1]?.replaceAll(/<[^>]+>/g, "");
}

async function highlighted(node: ReactNode) {
  const stream = await renderToReadableStream(node);
  await stream.allReady;
  return new Response(stream).text();
}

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
