import {
  codeToTokens,
  githubLight,
  isSupportedLanguage,
  LiveTokenizer,
  oneDarkPro,
  type ThemedToken,
} from "@pierre/highlights";
import { Fragment, useState, type ReactElement } from "react";

function renderLine(tokens: ThemedToken[], line: number) {
  return (
    <Fragment key={line}>
      {line > 0 && "\n"}
      {tokens.map(({ content, offset, htmlStyle }) => (
        <span key={offset} style={{ color: htmlStyle?.color }}>
          {content}
        </span>
      ))}
    </Fragment>
  );
}

export function createCodeRenderer() {
  let live: LiveTokenizer | undefined;
  let previous = "";
  let language = "";
  let lines: ReactElement[] = [];

  return (code: string, lang: string, streaming: boolean) => {
    if (!isSupportedLanguage(lang) || lang === "ansi") return code;
    const options = {
      lang,
      themes: { light: githubLight, dark: oneDarkPro },
      defaultColor: "light-dark()",
    };
    try {
      if (!streaming) {
        live?.dispose();
        live = undefined;
        return codeToTokens(code, options).tokens.map(renderLine);
      }

      // Words ends even an unfinished line with a newline. Keep it outside the editable text.
      const source = code.endsWith("\n") ? code.slice(0, -1) : code;
      if (!live || language !== lang || !source.startsWith(previous)) {
        live?.dispose();
        live = new LiveTokenizer({ ...options, code: source });
        language = lang;
        lines = [];
      } else if (source !== previous) {
        const line = live.lineCount - 1;
        const end = { line, character: live.getLineLength(line) };
        live.applyEdits([{ range: { start: end, end }, newText: source.slice(previous.length) }]);
        lines = lines.slice(0, line);
      }
      previous = source;
      for (let i = lines.length; i < live.lineCount; i++) {
        lines.push(renderLine(live.getLineTokens(i).tokens, i));
      }
      return (
        <>
          {lines}
          {code.endsWith("\n") && "\n"}
        </>
      );
    } catch {
      live?.dispose();
      live = undefined;
      return code;
    }
  };
}

export default function HighlightedCode({
  code,
  language,
  streaming,
}: {
  code: string;
  language: string;
  streaming: boolean;
}) {
  const [render] = useState(createCodeRenderer);
  return render(code, language, streaming);
}
