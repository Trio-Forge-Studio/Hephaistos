import { expect, it } from "vitest";
import { paletteColors } from "./palette.ts";
import {
  builtins,
  defaults,
  modes,
  readAppearance,
  readTheme,
  removeTheme,
  resolveMode,
  saveTheme,
  themeFile,
  themeFor,
  type Palette,
} from "./themes.ts";

it("starts on the system scheme with a neutral canvas and allows independent choices", () => {
  expect(readAppearance(null)).toEqual(defaults);
  expect(defaults.opacity).toBe(40);
  expect(themeFor(defaults, resolveMode(defaults, true)).dark.canvas).toBe("#000000");
  expect(themeFor(defaults, resolveMode(defaults, false)).light.canvas).toBe("#FFFFFF");
  const prefs = { ...defaults, light: "paper", dark: "indigo" };
  expect(themeFor(prefs, resolveMode(prefs, true)).name).toBe("Indigo");
  expect(themeFor(prefs, resolveMode(prefs, false)).name).toBe("Paper");
  expect(resolveMode({ ...prefs, scheme: "light" }, true)).toBe("light");
  expect(resolveMode({ ...prefs, scheme: "dark" }, false)).toBe("dark");
  expect(themeFor({ ...prefs, light: "removed" }, "light")).toBe(builtins[0]);
});

it.each([
  ["default", "#FF8A4C", "#FF8A4C"],
  ["indigo", "#574BC6", "#A9A1F4"],
  ["paper", "#914C60", "#E9A5AD"],
])("uses the %s accents in light and dark mode", (id, light, dark) => {
  const prefs = { ...defaults, light: id, dark: id };
  expect(themeFor(prefs, "light").light.accent).toBe(light);
  expect(themeFor(prefs, "dark").dark.accent).toBe(dark);
});

it("uses the Dark Bird neutral surfaces and keeps their contrast adjustable", () => {
  const dark = builtins[0].dark;
  const colors = paletteColors(dark, 100, 100);
  expect(colors).toMatchObject({
    canvas: "#000000",
    chrome: "#000000",
    sidebar: "#000000",
    panel: "#111111",
    raised: "#111111",
    selection: "#111111",
    bubble: "#1E1E1E",
    line: "#191919",
    input: "#1E1E1E",
    ink: "#F5F5F5",
    muted: "#818181",
    "sidebar-ink": "#F1F3F7",
    "sidebar-muted": "#A3A3A3",
    "sidebar-control": "#0A0A0A",
    "sidebar-line": "#141414",
    "sidebar-hover": "#131313",
    ember: "#FF8A4C",
    "on-ember": "#131313",
  });
  const stronger = paletteColors(dark, 145, 100);
  expect(luminance(stronger.line)).toBeGreaterThan(luminance(colors.line));
  expect(luminance(stronger.muted)).toBeGreaterThan(luminance(colors.muted));
  expect(readTheme(themeFile(builtins[0]))?.dark).toEqual(dark);
});

it("retains saved theme choices when reading a profile with the retired artwork switch", () => {
  const profile = { ...defaults, scheme: "light", dark: "indigo" };
  expect(readAppearance(JSON.stringify({ ...profile, art: false }))).toEqual(profile);
});

it("round-trips both palettes without exporting local IDs or accepting CSS", () => {
  const { light, dark } = builtins[2];
  const theme = { name: "Print", light, dark };
  const saved = { ...theme, id: crypto.randomUUID() };
  const json = themeFile(saved);
  expect(JSON.parse(json)).toEqual(theme);
  expect(readTheme(json)).toEqual(theme);
  expect(readTheme(JSON.stringify({ ...theme, css: "body{}", id: "default" }))).toEqual(theme);
  expect(readTheme(JSON.stringify({ name: "Missing", dark }))).toBeUndefined();
  expect(readTheme(JSON.stringify({ ...theme, name: " " }))).toBeUndefined();
  for (const color of ["#fff", "rgba(0,0,0,0)", "var(--color-ink)", "url(example)", "#00GG00"]) {
    expect(
      readTheme(JSON.stringify({ ...theme, dark: { ...dark, accent: color } })),
    ).toBeUndefined();
  }
  expect(readAppearance("broken")).toEqual(defaults);
  expect(readAppearance(JSON.stringify({ ...defaults, fontSize: 999 }))).toEqual(defaults);
});

it("keeps an edited theme across restarts and resets only its active mode on removal", () => {
  const custom = { ...builtins[0], name: "Midnight", id: crypto.randomUUID() };
  const created = saveTheme(defaults, custom);
  expect(themeFor(created, "light")).toEqual(custom);
  const updated = saveTheme({ ...created, light: "paper" }, { ...custom, name: "Midnight sky" });
  const restored = readAppearance(JSON.stringify(updated));
  expect(restored.custom).toHaveLength(1);
  expect(themeFor(restored, "dark").name).toBe("Midnight sky");
  expect(removeTheme(restored, custom.id)).toEqual({ ...defaults, light: "paper" });
});

function luminance(color: string) {
  const linear = (offset: number) => {
    const c = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5) + 0.05;
}
function readable(bg: string, fg: string) {
  const a = luminance(bg),
    b = luminance(fg);
  expect(Math.max(a, b) / Math.min(a, b), fg + " on " + bg).toBeGreaterThanOrEqual(4.5);
}
it("preserves surface colors and keeps labels readable across contrast settings", () => {
  const custom: Palette = {
    ...builtins[0].dark,
    sidebar: "#777777",
    accent: "#767676",
    panel: "#eeeeee",
    selection: "#101010",
    bubble: "#FEFEFE",
    text: "#000000",
  };
  for (const p of [...builtins.flatMap((t) => modes.map((m) => t[m])), custom]) {
    for (const contrast of [80, 100, 145]) {
      const c = paletteColors(p, contrast, 40);
      expect(c).toMatchObject({
        canvas: p.canvas,
        panel: p.panel,
        sidebar: p.sidebar,
        ember: p.accent,
        glass: p.panel + "66",
        "glass-canvas": p.canvas + "66",
      });
      for (const surface of [c.canvas, c.panel, c.raised, c.chrome]) {
        if (p === custom && surface !== c.canvas) continue;
        for (const fg of [c.ink, c.muted, c.code, c.mark, c.success, c.danger, c.warning])
          readable(surface, fg);
      }
      readable(c.sidebar, c["sidebar-ink"]);
      readable(c.sidebar, c["sidebar-muted"]);
      readable(c.panel, c["panel-ink"]);
      readable(c.raised, c["raised-ink"]);
      readable(c.bubble, c["bubble-ink"]);
      readable(c.ember, c["on-ember"]);
      readable(c.chrome, c["chrome-ink"]);
      readable(c.selection, c["selection-ink"]);
    }
  }
});
