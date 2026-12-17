export const locales = {
  en: { tag: "en-US", label: "English (en-US)" },
  fr: { tag: "fr-FR", label: "Français (fr-FR)" },
} as const;
export type Locale = keyof typeof locales;
export type Language = "system" | Locale;

export function resolveLocale(language: Language, systemLanguages: readonly string[]): Locale {
  if (language !== "system") return language;
  for (const tag of systemLanguages) {
    const primary = tag.split("-")[0]?.toLowerCase();
    if (primary === "fr" || primary === "en") return primary;
  }
  return "en";
}
