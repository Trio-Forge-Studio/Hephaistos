import type { ProjectView } from "../projectViews.tsx";
import type { Binding } from "./rules.ts";

interface Command {
  readonly label: string;
  readonly group: string;
  readonly defaults: readonly Binding[];
  readonly repeat?: boolean;
}

export const commands = {
  "commandPalette.toggle": {
    label: "Command Palette: Toggle",
    group: "Navigation",
    defaults: [{ key: "mod+k", when: "paletteOpen || !dialogOpen" }],
  },
  "settings.open": {
    label: "Settings: Open",
    group: "Navigation",
    defaults: [{ key: "ctrl+,", when: "!dialogOpen" }],
  },
  "usage.open": {
    label: "Usage: Open",
    group: "Navigation",
    defaults: [{ key: "ctrl+shift+u", when: "!dialogOpen" }],
  },
  "projects.switch": {
    label: "Projects: Switch",
    group: "Projects",
    defaults: [{ key: "ctrl+p", when: "!dialogOpen" }],
  },
  "project.new": {
    label: "Projects: New",
    group: "Projects",
    defaults: [{ key: "ctrl+n", when: "!dialogOpen" }],
  },
  "project.settings": { label: "Projects: Settings", group: "Projects", defaults: [] },
  "tab.close": {
    label: "Tab: Close",
    group: "Tabs",
    defaults: [{ key: "ctrl+w", when: "projectOpen && !dialogOpen" }],
  },
  "tab.next": {
    label: "Tab: Next",
    group: "Tabs",
    defaults: [{ key: "ctrl+tab", when: "projectOpen && !dialogOpen" }],
    repeat: true,
  },
  "tab.previous": {
    label: "Tab: Previous",
    group: "Tabs",
    defaults: [{ key: "ctrl+shift+tab", when: "projectOpen && !dialogOpen" }],
    repeat: true,
  },
  "view.agents": { label: "View: Threads", group: "Views", defaults: [] },
  "view.map": { label: "View: Map", group: "Views", defaults: [] },
  "view.assets": { label: "View: Assets", group: "Views", defaults: [] },
  "view.game": { label: "View: My Game", group: "Views", defaults: [] },
} as const satisfies Record<string, Command> & Record<`view.${ProjectView}`, Command>;
export type CommandId = keyof typeof commands;
export const commandIds = Object.keys(commands).filter((id): id is CommandId =>
  Object.hasOwn(commands, id),
);

export const contextKeys = {
  dialogOpen: "A dialog is open",
  paletteOpen: "The command palette is open",
  projectOpen: "A project tab is active",
  editableFocus: "A text field has focus",
  composerFocus: "The prompt editor has focus",
  isMac: "The platform is macOS",
} as const;
export type ContextKey = keyof typeof contextKeys;
export type ShortcutContext = Partial<Record<ContextKey, boolean>>;
