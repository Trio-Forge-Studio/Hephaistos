import { commands as english } from "../i18n/en/commands.ts";
import type { ProjectView } from "../projectViews.tsx";
import type { Binding } from "./rules.ts";

interface Command {
  readonly group: string;
  readonly defaults: readonly Binding[];
  readonly repeat?: boolean;
}

export const commands = {
  "commandPalette.toggle": {
    group: "navigation",
    defaults: [{ key: "mod+k", when: "paletteOpen || !dialogOpen" }],
  },
  "settings.open": {
    group: "navigation",
    defaults: [{ key: "ctrl+,", when: "!dialogOpen" }],
  },
  "usage.open": {
    group: "navigation",
    defaults: [{ key: "ctrl+shift+u", when: "!dialogOpen" }],
  },
  "projects.switch": {
    group: "projects",
    defaults: [{ key: "ctrl+p", when: "!dialogOpen" }],
  },
  "project.new": {
    group: "projects",
    defaults: [{ key: "ctrl+n", when: "!dialogOpen" }],
  },
  "project.settings": { group: "projects", defaults: [] },
  "tab.close": {
    group: "tabs",
    defaults: [{ key: "ctrl+w", when: "projectOpen && !dialogOpen" }],
  },
  "tab.next": {
    group: "tabs",
    defaults: [{ key: "ctrl+tab", when: "projectOpen && !dialogOpen" }],
    repeat: true,
  },
  "tab.previous": {
    group: "tabs",
    defaults: [{ key: "ctrl+shift+tab", when: "projectOpen && !dialogOpen" }],
    repeat: true,
  },
  "view.agents": { group: "views", defaults: [] },
  "view.map": { group: "views", defaults: [] },
  "view.assets": { group: "views", defaults: [] },
  "view.game": { group: "views", defaults: [] },
} as const satisfies Record<string, Command> & Record<`view.${ProjectView}`, Command>;
export type CommandId = keyof typeof commands;
export const commandIds = Object.keys(commands).filter((id): id is CommandId =>
  Object.hasOwn(commands, id),
);

export const contextKeys = english.context;
export type ContextKey = keyof typeof contextKeys;
export type ShortcutContext = Partial<Record<ContextKey, boolean>>;
