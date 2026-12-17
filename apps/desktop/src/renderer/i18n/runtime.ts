import { scheduleTask, useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import { workspaceValue } from "../workspaceStorage.ts";
import { en, type Messages } from "./en/index.ts";
import { loadMessages } from "./catalog.ts";
import { resolveLocale, type Language } from "./locales.ts";

export type { Messages };
export const registry = AtomRegistry.make({ scheduleTask, defaultIdleTTL: 400 });
const preference = workspaceValue("language-v1", Schema.Literals(["system", "en", "fr"])).pipe(
  Atom.keepAlive,
);
export const messagesAtom = Atom.make<Messages>(en).pipe(Atom.keepAlive);
export const useMessages = () => useAtomValue(messagesAtom);
export const useLanguage = () => useAtomValue(preference) ?? "system";

let request = 0;
async function applyLanguage() {
  const current = ++request;
  const language = registry.get(preference) ?? "system";
  const locale = resolveLocale(
    language,
    language === "system" ? window.rofoundry.systemLanguages() : [],
  );
  const messages = await loadMessages(locale);
  if (current !== request) return;
  document.documentElement.lang = messages.tag;
  registry.set(messagesAtom, messages);
}

export function setLanguage(language: Language) {
  registry.set(preference, language);
  return applyLanguage();
}

export async function initializeLanguage() {
  await applyLanguage();
  window.addEventListener("languagechange", () => {
    void applyLanguage();
  });
}
