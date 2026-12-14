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
