import { expect, it, vi, afterEach } from "vitest";
import { initializeLanguage, messagesAtom, registry, setLanguage } from "./runtime.ts";

afterEach(() => vi.unstubAllGlobals());

it("follows system changes until the user picks a language, including during a pending load", async () => {
  const device = new EventTarget();
  const values = new Map<string, string>();
  let languages = ["fr-CA"];
  vi.stubGlobal("document", { documentElement: { lang: "" } });
  vi.stubGlobal(
    "window",
    Object.assign(device, {
      rofoundry: { systemLanguages: () => languages },
      localStorage: {
        getItem: (key: string) => values.get(key),
        setItem: (key: string, value: string) => values.set(key, value),
      },
    }),
  );
  await initializeLanguage();
  expect(document.documentElement.lang).toBe("fr-FR");
  expect(registry.get(messagesAtom).workspace.newProject).toBe("Nouveau projet");
  languages = ["en-US"];
  device.dispatchEvent(new Event("languagechange"));
  await vi.waitFor(() => expect(document.documentElement.lang).toBe("en-US"));
  const pending = setLanguage("fr");
  expect(registry.get(messagesAtom).workspace.newProject).toBe("New project");
  await setLanguage("en");
  await pending;
  expect(values.get("language-v1")).toBe('"en"');
  languages = ["fr-FR"];
  device.dispatchEvent(new Event("languagechange"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(document.documentElement.lang).toBe("en-US");
  expect(registry.get(messagesAtom).workspace.newProject).toBe("New project");
});
