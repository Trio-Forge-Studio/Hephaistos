import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { PerformanceOverlayGate } from "./PerformanceOverlay.tsx";
import { App } from "./App.tsx";
import { initializeAppearance } from "./appearance.ts";

initializeAppearance();

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element.");

createRoot(root).render(
  <StrictMode>
    <App />
    <PerformanceOverlayGate />
  </StrictMode>,
);
