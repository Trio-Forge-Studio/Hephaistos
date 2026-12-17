import { RegistryContext } from "@effect/atom-react";
import { initializeLanguage, messagesAtom, registry } from "./i18n/runtime.ts";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { PerformanceOverlayGate } from "./PerformanceOverlay.tsx";
import { App } from "./App.tsx";
import { initializeAppearance } from "./appearance.ts";

initializeAppearance();
await initializeLanguage();
const opening = document.getElementById("opening");
if (opening) opening.textContent = registry.get(messagesAtom).workspace.opening;

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element.");

createRoot(root).render(
  <StrictMode>
    <RegistryContext.Provider value={registry}>
      <App />
      <PerformanceOverlayGate />
    </RegistryContext.Provider>
  </StrictMode>,
);
