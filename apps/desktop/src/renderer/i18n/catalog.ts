import { en, type Messages } from "./en/index.ts";
import type { Locale } from "./locales.ts";

const loaders: Record<Locale, () => Promise<{ default: Messages }>> = {
  en: () => Promise.resolve({ default: en }),
  fr: () => import("./fr/index.ts"),
};

export async function loadMessages(locale: Locale, load = loaders[locale]): Promise<Messages> {
  try {
    return (await load()).default;
  } catch {
    return en;
  }
}
