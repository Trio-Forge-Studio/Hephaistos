import { autocompletion, completionStatus, type CompletionContext } from "@codemirror/autocomplete";
import {
  history,
  historyKeymap,
  insertNewline,
  isolateHistory,
  standardKeymap,
} from "@codemirror/commands";
import { EditorState, StateEffect } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap, placeholder } from "@codemirror/view";
import { useAtom, useAtomValue } from "@effect/atom-react";
import {
  threadMentions,
  type Conversation,
  type ProjectId,
  type Thread,
} from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffectEvent, useLayoutEffect, useMemo, useRef } from "react";
import { threadsAtom } from "./atoms.ts";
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

function mentions(threads: readonly Thread[]) {
  return [
    EditorView.decorations.compute(["doc"], (state) =>
      Decoration.set(
        threadMentions(state.doc.toString(), threads).map(({ index, length }) =>
          Decoration.mark({ class: "thread-mention" }).range(index, index + length),
        ),
      ),
    ),
    autocompletion({
      icons: false,
      aboveCursor: true,
      interactionDelay: 0,
      override: [
        (context: CompletionContext) => {
          const typed = context.matchBefore(/(?<=^|[\s([{"'`])@[^\n@]{0,80}/u);
          if (!typed) return null;
          const query = typed.text.slice(1).toLowerCase();
          const options = threads
            .filter(({ title }) => title.toLowerCase().includes(query))
            .toSorted(
              (a, b) =>
                Number(!a.title.toLowerCase().startsWith(query)) -
                Number(!b.title.toLowerCase().startsWith(query)),
            )
            .map(({ title }) => ({ label: "@" + title, apply: "@" + title + " " }));
          return options.length ? { from: typed.from, options, filter: false } : null;
        },
      ],
    }),
  ];
}

const noThreads: readonly Thread[] = [];

const dismissedSuggestion = Atom.family((_id: DraftKey) =>
  Atom.make<string | undefined>(undefined),
);

export function PromptEditor({
  name,
  projectId,
  draftKey,
  pending,
  suggestion,
}: {
  suggestion: Conversation["suggestion"];
  name: string;
  readonly projectId: ProjectId;
  readonly draftKey: DraftKey;
  readonly pending: boolean;
}) {
  const threads = useAtomValue(threadsAtom(projectId), (state) =>
    AsyncResult.isSuccess(state) ? state.value : noThreads,
  );
  const others = useMemo(
    () => threads.filter(({ id, title }) => id !== draftKey && title.trim()),
    [threads, draftKey],
  );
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
          if (completionStatus(view.state) === "active") return false;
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
      mentions(others),
    ],
    [pending, label, prompt, hint, setDraft, dismiss, others],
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
    <div data-prompt-editor className="flex min-w-0 items-start">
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
