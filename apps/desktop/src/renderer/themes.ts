import * as Schema from "effect/Schema";
import * as Option from "effect/Option";

export const hex = Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/i));
export const Palette = Schema.Struct({
  canvas: hex,
  sidebar: hex,
  panel: hex,
  selection: hex,
  bubble: hex,
  text: hex,
  accent: hex,
  code: hex,
  success: hex,
  danger: hex,
  tones: Schema.optionalKey(
    Schema.Struct({
      muted: hex,
      border: hex,
      input: hex,
      sidebarText: hex,
      sidebarMuted: hex,
      sidebarControl: hex,
      sidebarHover: hex,
      sidebarBorder: hex,
      warning: hex,
    }),
  ),
});
export type Palette = typeof Palette.Type;
export const modes = ["light", "dark"] as const;
export type Mode = (typeof modes)[number];
export const Theme = Schema.Struct({
  name: Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(32)),
  light: Palette,
  dark: Palette,
});
export type Theme = typeof Theme.Type;

export const builtins = [
  {
    id: "default",
    name: "Default",
    light: {
      canvas: "#FFFFFF",
      sidebar: "#F5F5F5",
      panel: "#FAFAFA",
      selection: "#E5E5E5",
      bubble: "#F0F0F0",
      text: "#181818",
      accent: "#FF8A4C",
      code: "#285893",
      success: "#187351",
      danger: "#B53C40",
    },
    dark: {
      canvas: "#000000",
      sidebar: "#000000",
      panel: "#111111",
      selection: "#111111",
      bubble: "#1E1E1E",
      text: "#F5F5F5",
      accent: "#346BF1",
      code: "#F5F5F5",
      success: "#6ED8AB",
      danger: "#FF6467",
      tones: {
        muted: "#818181",
        border: "#191919",
        input: "#1E1E1E",
        sidebarText: "#F1F3F7",
        sidebarMuted: "#A3A3A3",
        sidebarControl: "#0A0A0A",
        sidebarHover: "#131313",
        sidebarBorder: "#141414",
        warning: "#FFB900",
      },
    },
  },
  {
    id: "indigo",
    name: "Indigo",
    light: {
      canvas: "#FBFBFF",
      sidebar: "#E9E9FB",
      panel: "#F3F3FD",
      selection: "#CDCCF7",
      bubble: "#E9E7FF",
      text: "#24233D",
      accent: "#FF8A4C",
      code: "#5345B4",
      success: "#11745B",
      danger: "#B42F56",
    },
    dark: {
      canvas: "#131522",
      sidebar: "#25254C",
      panel: "#1C2032",
      selection: "#454581",
      bubble: "#302F58",
      text: "#F3F3FC",
      accent: "#FF8A4C",
      code: "#B4ADFF",
      success: "#68DBB3",
      danger: "#FF91A2",
    },
  },
  {
    id: "paper",
    name: "Paper",
    light: {
      canvas: "#FAF6EE",
      sidebar: "#422B3B",
      panel: "#FFFDFA",
      selection: "#704353",
      bubble: "#F5E5D8",
      text: "#342632",
      accent: "#FF8A4C",
      code: "#88442F",
      success: "#227457",
      danger: "#B64045",
    },
    dark: {
      canvas: "#20191D",
      sidebar: "#352531",
      panel: "#30242B",
      selection: "#60414E",
      bubble: "#462F37",
      text: "#FFF1E2",
      accent: "#FF9659",
      code: "#F3B788",
      success: "#8FDFB7",
      danger: "#FF9692",
    },
  },
] as const satisfies readonly (Theme & { id: string })[];

const SavedTheme = Schema.Struct({ id: Schema.String.check(Schema.isUUID()), ...Theme.fields });
export type SavedTheme = typeof SavedTheme.Type;
export const widths = { Focused: "576px", Comfortable: "748px", Wide: "1000px", Full: "100%" };
export const rowHeights = { Compact: 28, Standard: 36, Spacious: 42 };
export const chatWidths = ["Focused", "Comfortable", "Wide", "Full"] as const;
export const rowSizes = ["Compact", "Standard", "Spacious"] as const;
export const fonts = ["Inter", "System", "Segoe UI", "Arial", "Georgia"] as const;
export const monoFonts = ["Cascadia Mono", "Consolas", "Courier New", "Lucida Console"] as const;
const Appearance = Schema.Struct({
  scheme: Schema.Literals(["system", ...modes]),
  light: Schema.String,
  dark: Schema.String,
  custom: Schema.Array(SavedTheme),
  contrast: Schema.Int.check(Schema.isBetween({ minimum: 80, maximum: 145 })),
  opacity: Schema.Int.check(Schema.isBetween({ minimum: 40, maximum: 100 })),
  width: Schema.Literals(chatWidths),
  rows: Schema.Literals(rowSizes),
  branch: Schema.Boolean,
  wrap: Schema.Boolean,
  font: Schema.Literals(fonts),
  fontSize: Schema.Int.check(Schema.isBetween({ minimum: 12, maximum: 18 })),
  mono: Schema.Literals(monoFonts),
  monoSize: Schema.Int.check(Schema.isBetween({ minimum: 11, maximum: 16 })),
});
export type Appearance = typeof Appearance.Type;
export const layoutDefaults = {
  contrast: 100,
  opacity: 92,
  width: "Comfortable",
  rows: "Standard",
  branch: true,
} as const;
export const typeDefaults = {
  font: fonts[0],
  fontSize: 14,
  mono: monoFonts[0],
  monoSize: 12,
  wrap: true,
} as const;
export const defaults: Appearance = {
  scheme: "system",
  light: "default",
  dark: "default",
  custom: [],
  ...layoutDefaults,
  ...typeDefaults,
};

const decodeSettings = Schema.decodeOption(Schema.fromJsonString(Appearance));
export function readAppearance(raw: string | null): Appearance {
  return Option.getOrElse(decodeSettings(raw ?? ""), () => defaults);
}

const decodeTheme = Schema.decodeOption(Schema.fromJsonString(Theme));
export function readTheme(raw: string) {
  return Option.getOrUndefined(decodeTheme(raw));
}

export function themeFile({ name, light, dark }: Theme) {
  return JSON.stringify({ name, light, dark }, null, 2) + "\n";
}

export function themeFor(prefs: Appearance, mode: Mode): SavedTheme {
  const id = prefs[mode];
  return builtins.find((t) => t.id === id) ?? prefs.custom.find((t) => t.id === id) ?? builtins[0];
}

export function resolveMode(prefs: Appearance, systemDark: boolean): Mode {
  return prefs.scheme === "system" ? (systemDark ? "dark" : "light") : prefs.scheme;
}

export function saveTheme(prefs: Appearance, theme: SavedTheme): Appearance {
  if (prefs.custom.some((t) => t.id === theme.id)) {
    return { ...prefs, custom: prefs.custom.map((t) => (t.id === theme.id ? theme : t)) };
  }
  return { ...prefs, light: theme.id, dark: theme.id, custom: [...prefs.custom, theme] };
}

export function removeTheme(prefs: Appearance, id: string): Appearance {
  return {
    ...prefs,
    custom: prefs.custom.filter((t) => t.id !== id),
    light: prefs.light === id ? "default" : prefs.light,
    dark: prefs.dark === id ? "default" : prefs.dark,
  };
}
