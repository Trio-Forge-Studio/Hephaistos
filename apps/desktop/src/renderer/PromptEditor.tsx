import {
  history,
  historyKeymap,
  insertNewline,
  isolateHistory,
  standardKeymap,
} from "@codemirror/commands";
import { EditorState, StateEffect } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap, placeholder } from "@codemirror/view";
import { useAtom } from "@effect/atom-react";
import type { Conversation } from "@hephaistos/contracts";
import * as Atom from "effect/reactivity/Atom";
import { useEffectEvent, useLayoutEffect, useMemo, useRef } from "react";
import { fileIcon, fileMatches } from "./FileChip.tsx";
import { draftMessage, isDraft, type DraftKey } from "./drafts.ts";

class FileIcon extends WidgetType {
  readonly name: string;

  constructor(name: string) {
    super();
    this.name = name;
  }

  override eq(other: FileIcon) {
    return this.name === other.name;
  }

  toDOM() {
    const wrapper = document.createElement("span");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "file-icon");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", "#" + this.name);
    svg.append(use);
    wrapper.append(svg);
    return wrapper;
  }
}

const files = EditorView.decorations.compute(["doc"], (state) =>
  Decoration.set(
    fileMatches(state.doc.toString()).flatMap((match) => {
      const icon = fileIcon(match[0]);
      return [
        Decoration.mark({
          class: "file-chip",
          attributes: { "data-file-type": icon.token ?? "default" },
          inclusiveStart: true,
        }).range(match.index, match.index + match[0].length),
        Decoration.widget({ widget: new FileIcon(icon.name), side: 1 }).range(match.index),
      ];
    }),
  ),
);

const dismissedSuggestion = Atom.family((_id: DraftKey) =>
  Atom.make<string | undefined>(undefined),
);

export function PromptEditor({
  name,
  draftKey,
  pending,
  suggestion,
}: {
  suggestion: Conversation["suggestion"];
  name: string;
  readonly draftKey: DraftKey;
  readonly pending: boolean;
}) {
  const [draft = "", setDraft] = useAtom(draftMessage(draftKey));
  const [dismissed, dismiss] = useAtom(dismissedSuggestion(draftKey));
  const hint = !draft && suggestion?.turnId !== dismissed ? suggestion : undefined;
  const label = "Message " + name;
  const prompt =
    hint?.text ?? (isDraft(draftKey) ? "Describe what to build or change…" : label + "…");
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const accept = () => {
    const view = editor.current;
    if (!hint || !view || view.state.doc.length) return;
    view.dispatch(view.state.replaceSelection(hint.text));
    view.focus();
  };
  const extensions = useMemo(
    () => [
      files,
      history(),
      EditorState.transactionExtender.of((transaction) =>
        transaction.isUserEvent("input.paste") ? { annotations: isolateHistory.of("after") } : null,
      ),
      EditorView.lineWrapping,
      EditorView.editable.of(!pending),
      EditorState.readOnly.of(pending),
      EditorView.contentAttributes.of({
        "aria-label": label,
        "aria-placeholder": prompt,
        ...(hint && {
          "aria-description": "Tab to insert the suggested prompt. Escape to dismiss.",
        }),
      }),
      placeholder(prompt),
      EditorView.updateListener.of(({ docChanged, state }) => {
        if (docChanged) setDraft(state.doc.toString() || undefined);
      }),
      EditorView.domEventHandlers({
        keydown(event, view) {
          if (event.isComposing || view.compositionStarted) return false;
          if (event.key === "Enter") {
            if (event.shiftKey) insertNewline(view);
            else view.dom.closest("form")?.requestSubmit();
            return true;
          }
          if (
            !hint ||
            view.state.doc.length ||
            event.shiftKey ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            (event.key !== "Tab" && event.key !== "Escape")
          )
            return false;
          event.stopPropagation();
          if (event.key === "Tab") {
            view.dispatch(view.state.replaceSelection(hint.text));
          } else dismiss(hint.turnId);
          return true;
        },
      }),
      keymap.of([...historyKeymap, ...standardKeymap]),
    ],
    [pending, label, prompt, hint, setDraft, dismiss],
  );
  const initialState = useEffectEvent(() =>
    EditorState.create({ doc: draft, selection: { anchor: draft.length }, extensions }),
  );
  useLayoutEffect(() => {
    const parent = host.current;
    if (!parent) return undefined;
    const view = new EditorView({ parent, state: initialState() });
    editor.current = view;
    if (
      parent.closest('.mosaic-panel[data-active="true"]') &&
      (isDraft(draftKey) || document.activeElement === document.body)
    )
      view.focus();
    return () => {
      editor.current = null;
      view.destroy();
    };
  }, [draftKey]);
  useLayoutEffect(() => {
    editor.current?.dispatch({ effects: StateEffect.reconfigure.of(extensions) });
  }, [extensions]);
  useLayoutEffect(() => {
    const view = editor.current;
    if (view && view.state.doc.toString() !== draft) view.setState(initialState());
  }, [draft]);
  return (
    <div className="flex min-w-0 items-start">
      <input type="hidden" name="prompt" value={draft} />
      <div className="min-w-0 flex-1" ref={host} />
      {hint && (
        <button
          type="button"
          tabIndex={-1}
          aria-label="Use suggested prompt"
          className="text-muted hover:text-ink"
          onPointerDown={(event) => event.preventDefault()}
          onClick={accept}
        >
          <kbd>Tab</kbd>
        </button>
      )}
    </div>
  );
}
