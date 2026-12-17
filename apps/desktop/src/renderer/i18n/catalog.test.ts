import { expect, it } from "vitest";
import { resolveLocale } from "./locales.ts";
import { loadMessages } from "./catalog.ts";

it("matches the first supported system language across regions", () => {
  expect(resolveLocale("system", ["es", "FR-CA", "en-US"])).toBe("fr");
  expect(resolveLocale("system", ["en-GB", "fr"])).toBe("en");
  expect(resolveLocale("system", ["fra", "de"])).toBe("en");
  expect(resolveLocale("system", [])).toBe("en");
});
it("respects explicit choices regardless of system preferences", () => {
  expect(resolveLocale("en", ["fr"])).toBe("en");
  expect(resolveLocale("fr", [])).toBe("fr");
});
it("loads French and falls back to English if the chunk is unavailable", async () => {
  const french = await loadMessages("fr");
  expect(french.tag).toBe("fr-FR");
  expect(french.settings.general.language).toBe("Langue");
  const fallback = await loadMessages("fr", () => Promise.reject(new Error("Missing chunk")));
  expect(fallback.tag).toBe("en-US");
  expect(fallback.settings.general.language).toBe("Language");
});
