import { RegistryProvider } from "@effect/atom-react";
import { loadMessages } from "../i18n/catalog.ts";
import { messagesAtom } from "../i18n/runtime.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { KeyboardSettings } from "./KeyboardSettings.tsx";

vi.mock("./store.ts", () => ({
  isMac: false,
  useOverrides: () => ({ "view.map": [{ key: "ctrl+k" }] }),
  useKeybindingsSaveError: () => true,
}));
it("shows conflicting custom shortcuts, unassigned commands and storage failures", () => {
  const html = renderToStaticMarkup(<KeyboardSettings />);
  expect(html).toContain("Also bound to: Command Palette: Toggle");
  expect(html).toContain("Also bound to: View: Map");
  expect(html).toContain("View: Threads, Unassigned");
  expect(html).toContain(">Custom<");
  expect(html).toContain("Shortcut changes apply only to this session.");
});

it("shows French command names in shortcut conflicts and recorder labels", async () => {
  const fr = await loadMessages("fr");
  const html = renderToStaticMarkup(
    <RegistryProvider initialValues={[[messagesAtom, fr]]}>
      <KeyboardSettings />
    </RegistryProvider>,
  );
  expect(html).toContain("Également attribué à : Vue : carte");
  expect(html).toContain("Vue : discussions, Non attribué");
  expect(html).toContain("Utilisation : ouvrir, Ctrl Maj U");
});
