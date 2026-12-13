// Adapted from t3code, Copyright (c) 2026 T3 Tools Inc. (MIT). See THIRD_PARTY_NOTICES.md.
import { useEffectEvent, useLayoutEffect } from "react";
import { commands, type CommandId, type ShortcutContext } from "./commands.ts";
import { chordId, matchCommand, shortcutFromEvent } from "./rules.ts";
import { getKeybindingRules, isMac } from "./store.ts";

export type Handlers = Partial<Record<CommandId, (event: KeyboardEvent) => boolean | void>>;
interface Options {
  readonly context?: () => ShortcutContext;
}
interface Scope extends Options {
  readonly handlers: () => Handlers;
}
const scopes: Scope[] = [];
// Electron's hidden default menu closes the window on Ctrl+W even when no tab can close.
const reserved = new Set(["ctrl+w"]);

const editable =
  'input,textarea,select,[contenteditable]:not([contenteditable="false"]),.cm-editor';

function keydown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return;
  const target = event.target instanceof Element ? event.target : null;
  const shortcut = shortcutFromEvent(event, isMac);
  if (shortcut && reserved.has(chordId(shortcut))) event.preventDefault();
  if (target?.closest("[data-keybinding-capture]")) return;
  const editableFocus = Boolean(target?.closest(editable));
  // A character typed into a text field is text, whatever a rule binds that bare key to.
  const typing = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
  if (typing && editableFocus) return;
  const readContext = () => {
    const context: ShortcutContext = {
      isMac,
      dialogOpen:
        document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]') !== null,
      editableFocus,
      composerFocus: Boolean(target?.closest("[data-prompt-editor]")),
    };
    for (const scope of scopes) Object.assign(context, scope.context?.());
    return context;
  };
  const command = matchCommand(event, getKeybindingRules(), readContext, isMac);
  if (!command) return;
  const definition = commands[command];
  for (let i = scopes.length - 1; i >= 0; i--) {
    const handler = scopes[i]?.handlers()[command];
    if (!handler) continue;
    if (
      (event.repeat && !("repeat" in definition && definition.repeat)) ||
      handler(event) !== false
    ) {
      event.preventDefault();
      return;
    }
  }
}

export function registerCommands(handlers: Handlers, options: Options = {}) {
  return registerScope({ handlers: () => handlers, ...options });
}
function registerScope(scope: Scope) {
  if (!scopes.length) window.addEventListener("keydown", keydown);
  scopes.push(scope);
  return () => {
    const index = scopes.indexOf(scope);
    if (index >= 0) scopes.splice(index, 1);
    if (!scopes.length) window.removeEventListener("keydown", keydown);
  };
}

export function useCommands(handlers: Handlers, context?: ShortcutContext) {
  const currentHandlers = useEffectEvent(() => handlers);
  const currentContext = useEffectEvent(() => context ?? {});
  useLayoutEffect(() => registerScope({ handlers: currentHandlers, context: currentContext }), []);
}
