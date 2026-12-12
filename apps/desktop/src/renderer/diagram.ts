import DOMPurify from "dompurify";
import { renderAsync, type MathResolver } from "pele/lazy";

async function mathLabels(): Promise<MathResolver> {
  const { default: katex } = await import("katex");
  return (tex, size) => {
    const probe = document.createElement("span");
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font-size:${size}px`;
    try {
      katex.render(tex, probe, {
        output: "mathml",
        displayMode: true,
        trust: false,
        maxSize: 20,
        maxExpand: 1000,
      });
      const math = probe.querySelector("math");
      if (!math) return null;
      math.querySelector("annotation")?.remove();
      document.body.append(probe);
      const { width, height } = math.getBoundingClientRect();
      return { html: math.outerHTML, width, height };
    } catch {
      // Pele falls back to the original label for unsupported TeX.
      return null;
    } finally {
      probe.remove();
    }
  };
}

export async function renderDiagram(source: string) {
  const math = source.includes("$$") ? await mathLabels() : undefined;
  const { svg } = await renderAsync(source, {
    ...(math && { math }),
    links: false,
    images: false,
    responsive: false,
    fontFamily: getComputedStyle(document.body).fontFamily,
  });
  return DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, mathMl: !!math },
    // Pele embeds each MathML label inside foreignObject > div.
    ADD_TAGS: math ? ["foreignObject", "div"] : [],
    HTML_INTEGRATION_POINTS: { foreignobject: !!math },
    FORBID_TAGS: ["a", "image", "use", "style", "mglyph"],
    FORBID_ATTR: ["href", "xlink:href", "src", "srcset"],
    RETURN_DOM_FRAGMENT: true,
  });
}
