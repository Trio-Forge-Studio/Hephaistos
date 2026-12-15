import { autocompletion, completionStatus, type CompletionContext } from "@codemirror/autocomplete";
import {
  history,
  historyKeymap,
  insertNewline,
  isolateHistory,
  standardKeymap,
} from "@codemirror/commands";
import { EditorState, StateEffect, StateField, type TransactionSpec } from "@codemirror/state";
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
import {
  CONTEXT_AFTER,
  CONTEXT_BEFORE,
  dictationAtom,
  dictationControlAtom,
  needsSpace,
  spaceDictation,
  type ComposerContext,
  type Dictating,
  type DictationView,
} from "./speech/dictation.ts";
import { speechStatusAtom } from "./speech/status.ts";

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

type Spoken = Omit<Dictating, "target">;

const showDictation = StateEffect.define<Spoken | null>();

class DictationText extends WidgetType {
  readonly spoken: Spoken;
  readonly lead: boolean;

  constructor(spoken: Spoken, lead: boolean) {
    super();
    this.spoken = spoken;
    this.lead = lead;
  }

  override eq(other: DictationText) {
    return (
      this.lead === other.lead &&
      this.spoken.phase === other.spoken.phase &&
      this.spoken.preview.committed === other.spoken.preview.committed &&
      this.spoken.preview.tentative === other.spoken.preview.tentative
    );
  }

  toDOM() {
    const root = document.createElement("span");
    root.className = "dictation-preview";
    const { committed, tentative } = this.spoken.preview;
    const lead = this.lead ? " " : "";
    if (this.spoken.phase === "cleaning") {
      const label = document.createElement("span");
      label.className = "dictation-label";
      label.textContent = " Cleaning up…";
      root.dataset.cleaning = "";
      root.append(lead + committed.trimStart(), label);
      return root;
    }
    if (!(committed + tentative).trim()) {
      root.dataset.empty = "";
      root.textContent = lead + (this.spoken.phase === "finishing" ? "…" : "Listening…");
      return root;
    }
    const guess = document.createElement("span");
    guess.className = "dictation-tentative";
    guess.textContent = committed ? tentative : tentative.trimStart();
    root.append(lead + committed.trimStart(), guess);
    return root;
  }
}

const dictationPreview = StateField.define<Spoken | null>({
  create: () => null,
  update: (value, transaction) =>
    transaction.effects.reduce(
      (current, effect) => (effect.is(showDictation) ? effect.value : current),
      value,
    ),
  provide: (field) =>
    EditorView.decorations.compute([field, "doc", "selection"], (state) => {
      const spoken = state.field(field);
      if (!spoken) return Decoration.none;
      const at = state.selection.main.head;
      const { committed, tentative } = spoken.preview;
      const lead = needsSpace(
        state.sliceDoc(Math.max(0, at - 1), at),
        (committed + tentative).trimStart() || "…",
      );
      return Decoration.set(
        Decoration.widget({ widget: new DictationText(spoken, lead), side: 1 }).range(at),
      );
    }),
});

export function insertDictation(state: EditorState, text: string): TransactionSpec | undefined {
  if (state.readOnly) return undefined;
  const { from, to } = state.selection.main;
  const insert = spaceDictation(
    text,
    state.sliceDoc(Math.max(0, from - 1), from),
    state.sliceDoc(to, Math.min(state.doc.length, to + 1)),
  );
  if (!insert) return { effects: showDictation.of(null) };
  return {
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    effects: showDictation.of(null),
    annotations: isolateHistory.of("full"),
    userEvent: "input.dictation",
    scrollIntoView: true,
  };
}

/** The text around the selection that dictation would replace, capped for cleanup. */
export function dictationContext(state: EditorState): ComposerContext {
  const { from, to } = state.selection.main;
  return {
    before: state.sliceDoc(Math.max(0, from - CONTEXT_BEFORE), from),
    after: state.sliceDoc(to, Math.min(state.doc.length, to + CONTEXT_AFTER)),
  };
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

const announcements: Record<DictationView["phase"], string> = {
  idle: "",
  starting: "Listening",
  recording: "Listening",
  finishing: "Transcribing",
  cleaning: "Cleaning up",
};

export function DictationStatus({ target }: { readonly target: DraftKey }) {
  const phase = useAtomValue(dictationAtom, (view) =>
    view.phase !== "idle" && view.target === target ? view.phase : "idle",
  );
  return (
    <span role="status" className="sr-only">
      {announcements[phase]}
    </span>
  );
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
  const dictation = useAtomValue(dictationControlAtom);
  const spoken = useAtomValue(dictationAtom, (view) =>
    view.phase !== "idle" && view.target === draftKey ? view : null,
  );
  const ready = useAtomValue(
    speechStatusAtom,
    (result) => AsyncResult.isSuccess(result) && result.value.download.state === "ready",
  );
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
      dictationPreview,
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
        focus() {
          if (ready) dictation.warm();
        },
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
    [pending, label, prompt, hint, setDraft, dismiss, others, ready, dictation],
  );
  const initialState = useEffectEvent(
    () =>
      EditorState.create({ doc: draft, selection: { anchor: draft.length }, extensions }).update({
        effects: showDictation.of(spoken),
      }).state,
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
  useLayoutEffect(
    () =>
      dictation.attach(draftKey, {
        insert: (text) => {
          const view = editor.current;
          const insert = view && insertDictation(view.state, text);
          if (insert) view.dispatch(insert);
          return !!insert;
        },
        context: () => {
          const view = editor.current;
          return view ? dictationContext(view.state) : { before: "", after: "" };
        },
      }),
    [dictation, draftKey],
  );
  useLayoutEffect(() => {
    editor.current?.dispatch({ effects: showDictation.of(spoken) });
  }, [spoken]);
  return (
    <div
      data-prompt-editor={draftKey}
      data-dictation={spoken?.phase}
      className="flex min-w-0 items-start"
    >
      <div className="min-w-0 flex-1" ref={host} />
      <DictationStatus target={draftKey} />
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
