import type { Dictation } from "./dictation.ts";

export const PENDING_MS = 200;

export type Hold =
  | { readonly key: "up" }
  | { readonly key: "pending"; readonly since: number }
  | { readonly key: "held"; readonly since: number }
  | { readonly key: "typing" };

export type KeyInput =
  | {
      readonly type: "keydown" | "keyup";
      readonly code: string;
      readonly repeat: boolean;
      readonly timeStamp: number;
    }
  | { readonly type: "blur" }
  | { readonly type: "elapsed" };

export interface Step {
  readonly hold: Hold;
  readonly action: "start" | "release" | "cancel" | null;
  readonly prevent: boolean;
}

export const up: Hold = { key: "up" };

function synthetic(input: Extract<KeyInput, { code: string }>, since: number) {
  return input.code === "ControlLeft" && (input.repeat || input.timeStamp === since);
}

export function pushToTalk(hold: Hold, input: KeyInput): Step {
  const stay: Step = { hold, action: null, prevent: false };
  if (input.type === "blur")
    return { hold: up, action: hold.key === "held" ? "release" : null, prevent: false };
  if (input.type === "elapsed")
    return hold.key === "pending"
      ? { hold: { key: "held", since: hold.since }, action: "start", prevent: false }
      : stay;
  const rightAlt = input.code === "AltRight";
  if (hold.key === "up")
    return rightAlt && input.type === "keydown" && !input.repeat
      ? { hold: { key: "pending", since: input.timeStamp }, action: null, prevent: false }
      : stay;
  if (hold.key === "typing")
    return rightAlt && input.type === "keyup" ? { hold: up, action: null, prevent: true } : stay;
  const started = hold.key === "held";
  if (rightAlt)
    return input.type === "keyup"
      ? { hold: up, action: started ? "release" : null, prevent: true }
      : stay;
  if (input.type === "keyup" || synthetic(input, hold.since)) return stay;
  const send = input.code === "Enter" || input.code === "NumpadEnter";
  return {
    hold: { key: "typing" },
    action: started ? (send ? "release" : "cancel") : null,
    prevent: false,
  };
}

const dialog = '[role="dialog"], [role="alertdialog"], dialog[open]';
/** Surfaces that close on Esc themselves, so Esc is theirs and not dictation's. */
const surface = dialog + ', [role="menu"], [role="listbox"]';
const editable = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

function activeComposer(dictation: Dictation) {
  if (document.querySelector(dialog)) return undefined;
  const focused = document.activeElement;
  const editor =
    focused?.closest<HTMLElement>("[data-prompt-editor]") ??
    (focused?.closest(editable)
      ? undefined
      : [
          ...document.querySelectorAll<HTMLElement>(
            '.mosaic-panel[data-active="true"] [data-prompt-editor]',
          ),
        ].find((element) => element.checkVisibility()));
  const target = dictation.attached(editor?.dataset.promptEditor);
  const field = editor?.querySelector<HTMLElement>('.cm-content[contenteditable="true"]');
  return target && field ? { target, field } : undefined;
}

export function bindPushToTalk(dictation: Dictation) {
  let hold = up;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pressed: ReturnType<typeof activeComposer>;
  const apply = (input: KeyInput, event?: Event) => {
    const step = pushToTalk(hold, input);
    hold = step.hold;
    if (hold.key !== "pending") clearTimeout(timer);
    if (step.prevent) event?.preventDefault();
    if (step.action === "start" && pressed) {
      if (!pressed.field.contains(document.activeElement)) pressed.field.focus();
      dictation.start(pressed.target);
    }
    if (step.action === "release") dictation.release();
    // Typing during the hold: only the recording this press started goes, never a text on its way.
    if (step.action === "cancel") dictation.drop();
  };
  const keydown = (event: KeyboardEvent) => {
    if (
      event.key === "Escape" &&
      !document.querySelector(surface) &&
      dictation.escape(activeComposer(dictation)?.target)
    ) {
      event.preventDefault();
      event.stopPropagation();
    }
    const input = {
      type: "keydown",
      code: event.code,
      repeat: event.repeat,
      timeStamp: event.timeStamp,
    } as const;
    if (pushToTalk(hold, input).hold.key === "pending" && hold.key === "up") {
      pressed = activeComposer(dictation);
      if (!pressed) return;
      timer = setTimeout(() => apply({ type: "elapsed" }), PENDING_MS);
    }
    apply(input, event);
  };
  const keyup = (event: KeyboardEvent) =>
    apply(
      { type: "keyup", code: event.code, repeat: event.repeat, timeStamp: event.timeStamp },
      event,
    );
  const blur = (event: FocusEvent) => apply({ type: "blur" }, event);
  window.addEventListener("keydown", keydown, true);
  window.addEventListener("keyup", keyup, true);
  window.addEventListener("blur", blur);
  return () => {
    clearTimeout(timer);
    window.removeEventListener("keydown", keydown, true);
    window.removeEventListener("keyup", keyup, true);
    window.removeEventListener("blur", blur);
  };
}
