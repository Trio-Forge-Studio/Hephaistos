import { useSyncExternalStore } from "react";
import {
  readAppearance,
  resolveMode,
  rowHeights,
  themeFor,
  widths,
  type Appearance,
} from "./themes.ts";
import { paletteColors } from "./palette.ts";

const storageKey = "appearance-v1";
const system = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();
function loadSettings() {
  try {
    return readAppearance(localStorage.getItem(storageKey));
  } catch {
    return readAppearance(null);
  }
}
let settings = loadSettings();
let mode = resolveMode(settings, system.matches);
let saveError = false;
let dialogs = 0;
let symbols = "";

function caption() {
  const color = document.documentElement.style.getPropertyValue(
    dialogs ? "--color-ink" : "--color-chrome-ink",
  );
  if (symbols !== color) {
    symbols = color;
    void window.hephaistos.setCaptionColor(color);
  }
}

export function dimCaption() {
  dialogs++;
  caption();
  return () => {
    dialogs--;
    caption();
  };
}

function apply() {
  const root = document.documentElement;
  mode = resolveMode(settings, system.matches);
  const theme = themeFor(settings, mode);
  root.dataset.mode = mode;
  root.dataset.theme = theme.id;
  root.toggleAttribute("data-opaque-glass", settings.opacity === 100);
  root.style.colorScheme = mode;
  const colors = paletteColors(theme[mode], settings.contrast, settings.opacity);
  for (const [role, value] of Object.entries(colors)) {
    root.style.setProperty("--color-" + role, value);
  }
  const vars = {
    "font-sans":
      settings.font === "System"
        ? "system-ui, sans-serif"
        : '"' + settings.font + '", "Segoe UI", system-ui, sans-serif',
    "font-mono": '"' + settings.mono + '", Consolas, monospace',
    "code-size": settings.monoSize + "px",
    "code-wrap": settings.wrap ? "pre-wrap" : "pre",
    "chat-width": widths[settings.width],
    "thread-height": rowHeights[settings.rows] + "px",
    "branch-display": settings.branch ? "flex" : "none",
  };
  for (const [key, value] of Object.entries(vars)) root.style.setProperty("--" + key, value);
  root.style.fontSize = settings.fontSize + "px";
  caption();
  for (const fn of listeners) fn();
}

export function initializeAppearance() {
  apply();
  system.addEventListener("change", () => {
    if (settings.scheme === "system") apply();
  });
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export const useAppearance = () => useSyncExternalStore(subscribe, () => settings);
export const useMode = () => useSyncExternalStore(subscribe, () => mode);
export const useAppearanceSaveError = () => useSyncExternalStore(subscribe, () => saveError);

export function updateAppearance(patch: Partial<Appearance>) {
  settings = { ...settings, ...patch };
  try {
    localStorage.setItem(storageKey, JSON.stringify(settings));
    saveError = false;
  } catch {
    saveError = true;
  }
  apply();
}
