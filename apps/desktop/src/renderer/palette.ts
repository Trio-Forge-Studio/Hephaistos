import type { Palette } from "./themes.ts";

function channel(color: string, offset: number) {
  return Number.parseInt(color.slice(offset, offset + 2), 16);
}

function mix(base: string, tint: string, weight: number) {
  const byte = (offset: number) => {
    const value = channel(base, offset) * (1 - weight) + channel(tint, offset) * weight;
    return Math.round(value).toString(16).padStart(2, "0");
  };
  return "#" + byte(1) + byte(3) + byte(5);
}

function luminance(color: string) {
  const linear = (offset: number) => {
    const c = channel(color, offset) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
}

function readable(background: string, preferred: string, others: readonly string[] = []) {
  const base = luminance(background) + 0.05;
  const darkInk = (value: number) => value * value > 0.05 * 1.05;
  const endpoint = darkInk(base) ? "#000000" : "#ffffff";
  const surfaces = [
    base,
    ...others
      .map((color) => luminance(color) + 0.05)
      .filter((value) => darkInk(value) === darkInk(base)),
  ];
  for (let step = 0; step < 20; step++) {
    const color = step === 0 ? preferred : mix(preferred, endpoint, step / 20);
    const value = luminance(color) + 0.05;
    if (surfaces.every((surface) => Math.max(surface, value) >= 4.5 * Math.min(surface, value)))
      return color;
  }
  return endpoint;
}

export function paletteColors(palette: Palette, contrast: number, opacity: number) {
  const { canvas, sidebar, panel, selection, bubble, text, accent, tones } = palette;
  const scale = contrast / 100;
  const light = luminance(canvas) > 0.18;
  const localInk = (color: string) =>
    readable(color, tones ? text : luminance(color) > 0.18 ? "#131313" : "#fafafa");
  const sidebarInk = tones ? readable(sidebar, tones.sidebarText) : localInk(sidebar);
  const panelInk = localInk(panel);
  const raised = tones ? panel : mix(panel, panelInk, light ? 0.06 : 0.08);
  const chrome =
    light && luminance(sidebar) < 0.18
      ? mix(canvas, sidebar, 0.08)
      : mix(canvas, sidebar, light ? 0.88 : 0.63);
  const alpha = Math.round((255 * opacity) / 100);
  const glassAlpha = alpha.toString(16).padStart(2, "0");
  const glassBase = mix(canvas, panel, alpha / 255);
  const surfaces = [panel, raised, chrome, glassBase];
  const sharedInk = (color: string) => readable(canvas, color, surfaces);
  const ink = sharedInk(text);
  const adjust = (base: string, target: string, foreground: string) =>
    scale === 1
      ? target
      : scale < 1
        ? mix(base, target, scale)
        : mix(target, foreground, (scale - 1) * 0.4);
  const muted = (base: string, foreground: string, amount: number, target?: string) =>
    target
      ? adjust(base, target, foreground)
      : mix(base, foreground, Math.min(0.95, amount * scale));

  return {
    canvas,
    panel,
    raised,
    chrome,
    line: tones
      ? adjust(canvas, tones.border, ink)
      : mix(canvas, ink, (light ? 0.13 : 0.17) * scale),
    edge: tones
      ? adjust(canvas, tones.input, ink)
      : mix(canvas, ink, (light ? 0.21 : 0.26) * scale),
    input: tones?.input ?? canvas,
    ink,
    muted: sharedInk(muted(canvas, ink, light ? 0.71 : 0.69, tones?.muted)),
    ember: accent,
    "on-ember": readable(accent, luminance(accent) > 0.18 ? "#131313" : "#FFFFFF"),
    mark: sharedInk(accent),
    success: sharedInk(palette.success),
    warning: sharedInk(tones?.warning ?? (light ? "#935107" : "#FFCC7B")),
    danger: sharedInk(palette.danger),
    code: sharedInk(palette.code),
    sidebar,
    "sidebar-ink": sidebarInk,
    "sidebar-muted": readable(
      sidebar,
      muted(sidebar, sidebarInk, luminance(sidebar) > 0.18 ? 0.68 : 0.62, tones?.sidebarMuted),
    ),
    "sidebar-line": tones
      ? adjust(sidebar, tones.sidebarBorder, sidebarInk)
      : mix(sidebar, sidebarInk, 0.14 * scale),
    "sidebar-control": tones?.sidebarControl ?? mix(sidebar, sidebarInk, 0.06),
    "sidebar-hover": tones?.sidebarHover ?? mix(sidebar, sidebarInk, 0.1),
    selection,
    "selection-ink": localInk(selection),
    bubble,
    "bubble-ink": localInk(bubble),
    "panel-ink": panelInk,
    "panel-muted": readable(panel, muted(panel, panelInk, 0.69, tones?.muted)),
    "raised-ink": readable(raised, panelInk),
    "chrome-ink": readable(chrome, ink),
    glass: panel + glassAlpha,
    "glass-canvas": canvas + glassAlpha,
    "glass-ink": readable(glassBase, panelInk),
  };
}
