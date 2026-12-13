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
  readonly handlers: Handlers;
}
const scopes: Scope[] = [];
// Electron's hidden default menu closes the window on Ctrl+W even when no tab can close.
const reserved = new Set(["ctrl+w"]);

function keydown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest("[data-keybinding-capture]")) return;
  const shortcut = shortcutFromEvent(event, isMac);
  const prevent = shortcut && reserved.has(chordId(shortcut));
  const readContext = () => {
    const context: ShortcutContext = {
      isMac,
      dialogOpen:
        document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]') !== null,
      editableFocus: Boolean(
        target?.closest(
          'input,textarea,select,[contenteditable]:not([contenteditable="false"]),.cm-editor',
        ),
      ),
      composerFocus: Boolean(target?.closest("[data-prompt-editor]")),
    };
    for (const scope of scopes) Object.assign(context, scope.context?.());
    return context;
  };
  const command = matchCommand(event, getKeybindingRules(), readContext, isMac);
  if (command) {
    const definition = commands[command];
    for (let i = scopes.length - 1; i >= 0; i--) {
      const handler = scopes[i]?.handlers[command];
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
  if (prevent) event.preventDefault();
}

export function registerCommands(handlers: Handlers, options: Options = {}) {
  return registerScope({ handlers, ...options });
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
  useLayoutEffect(() => {
    return registerScope({
      get handlers() {
        return currentHandlers();
      },
      context: currentContext,
    });
  }, []);
}
