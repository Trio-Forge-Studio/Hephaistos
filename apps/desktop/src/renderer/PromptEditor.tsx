import { autocompletion, completionStatus, type CompletionContext } from "@codemirror/autocomplete";
import {
  history,
  historyKeymap,
  insertNewline,
  isolateHistory,
  standardKeymap,
} from "@codemirror/commands";
import {
  EditorState,
  StateEffect,
  StateField,
  type ChangeDesc,
  type TransactionSpec,
} from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap, placeholder } from "@codemirror/view";
import { useAtom, useAtomValue } from "@effect/atom-react";
import {
  CLEANUP_CONTEXT_CHARACTERS,
  threadMentions,
  type Conversation,
  type DictationId,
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
  composerPhase,
  dictationAtom,
  dictationControlAtom,
  needsSpace,
  spaceDictation,
  type ComposerContext,
  type ComposerPhase,
  type Dictating,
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

export const showDictation = StateEffect.define<readonly Dictating[]>();

/** Where a dictation's text goes, and its rank among texts that wait at the same place. */
export interface Placement {
  readonly id: DictationId;
  readonly order: number;
}

interface Pin {
  readonly from: number;
  readonly to: number;
  readonly order: number;
}

const pinned = StateEffect.define<Placement & Pin>();
const placed = StateEffect.define<Placement>();

export class DictationText extends WidgetType {
  readonly spoken: Dictating;
  readonly lead: boolean;

  constructor(spoken: Dictating, lead: boolean) {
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

/**
 * Follows a pin through an edit. A pin keeps out text typed at its edges, so
 * the dictated text goes before what was typed where it waits. A text placed at
 * the same spot stays before the pins of later dictations. A selection that the
 * edit changes is no longer replaced.
 */
function follow(pin: Pin, changes: ChangeDesc, placement: Placement | undefined): Pin {
  let collapsed = pin.from === pin.to;
  changes.iterChangedRanges((fromA, toA) => {
    if (fromA < pin.to && toA > pin.from) collapsed = true;
  });
  if (!collapsed)
    return { ...pin, from: changes.mapPos(pin.from, 1), to: changes.mapPos(pin.to, -1) };
  const at = changes.mapPos(pin.from, placement && pin.order > placement.order ? 1 : -1);
  return { ...pin, from: at, to: at };
}

interface Shown {
  readonly jobs: readonly Dictating[];
  readonly pins: ReadonlyMap<DictationId, Pin>;
}

export const dictationPreview = StateField.define<Shown>({
  create: () => ({ jobs: [], pins: new Map() }),
  update: (value, transaction) => {
    let { jobs, pins } = value;
    let placement: Placement | undefined;
    for (const effect of transaction.effects) {
      if (effect.is(showDictation)) jobs = effect.value;
      if (effect.is(placed)) placement = effect.value;
    }
    if (transaction.docChanged || placement) {
      const next = new Map<DictationId, Pin>();
      for (const [id, pin] of pins)
        if (id !== placement?.id)
          next.set(id, transaction.docChanged ? follow(pin, transaction.changes, placement) : pin);
      pins = next;
    }
    if (placement) {
      const { id } = placement;
      jobs = jobs.filter((job) => job.id !== id);
    }
    for (const effect of transaction.effects)
      if (effect.is(pinned)) {
        const { id, from, to, order } = effect.value;
        pins = new Map(pins).set(id, { from, to, order });
      }
    return jobs === value.jobs && pins === value.pins ? value : { jobs, pins };
  },
  provide: (field) =>
    EditorView.decorations.compute([field, "doc", "selection"], (state) => {
      const { jobs, pins } = state.field(field);
      if (!jobs.length) return Decoration.none;
      const head = state.selection.main.head;
      // A text that cleans sits at its pin, before the cursor. A recording follows the cursor.
      const widgets = jobs
        .map((job, index) => {
          const pin = job.phase === "cleaning" ? pins.get(job.id) : undefined;
          const side = job.phase === "cleaning" ? index - 1000 : index + 1;
          return { job, at: pin?.to ?? head, side };
        })
        .toSorted((a, b) => a.at - b.at || a.side - b.side);
      return Decoration.set(
        widgets.map(({ job, at, side }, index) => {
          const { committed, tentative } = job.preview;
          const lead =
            widgets[index - 1]?.at === at ||
            needsSpace(
              state.sliceDoc(Math.max(0, at - 1), at),
              (committed + tentative).trimStart() || "…",
            );
          return Decoration.widget({ widget: new DictationText(job, lead), side }).range(at);
        }),
      );
    }),
});

/** Pins the selection as the place for a dictation's text. */
export function pinDictation(state: EditorState, placement: Placement): TransactionSpec {
  const { from, to } = state.selection.main;
  return { effects: pinned.of({ ...placement, from, to }) };
}

/**
 * Inserts dictated text at its pin, or at the selection. The cursor moves past
 * the text only when it still sits where the text goes.
 */
export function insertDictation(
  state: EditorState,
  text: string,
  placement?: Placement,
): TransactionSpec | undefined {
  if (state.readOnly) return undefined;
  const selection = state.selection.main;
  const pin = placement && state.field(dictationPreview, false)?.pins.get(placement.id);
  const { from, to } = pin ?? selection;
  const insert = spaceDictation(
    text,
    state.sliceDoc(Math.max(0, from - 1), from),
    state.sliceDoc(to, Math.min(state.doc.length, to + 1)),
  );
  const effects = placement ? [placed.of(placement)] : [];
  if (!insert) return { effects };
  const here = !pin || (selection.from >= pin.from && selection.to <= pin.to);
  return {
    changes: { from, to, insert },
    ...(here && { selection: { anchor: from + insert.length } }),
    effects,
    annotations: isolateHistory.of("full"),
    userEvent: "input.dictation",
    scrollIntoView: here,
  };
}

/** The text around the selection that dictation would replace, capped for cleanup. */
export function dictationContext(state: EditorState): ComposerContext {
  const { from, to } = state.selection.main;
  return {
    before: state.sliceDoc(Math.max(0, from - CLEANUP_CONTEXT_CHARACTERS), from),
    after: state.sliceDoc(to, Math.min(state.doc.length, to + CLEANUP_CONTEXT_CHARACTERS)),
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

const announcements: Record<ComposerPhase, string> = {
  idle: "",
  starting: "Listening",
  recording: "Listening",
  finishing: "Transcribing",
  cleaning: "Cleaning up",
};

export function DictationStatus({ target }: { readonly target: DraftKey }) {
  const phase = useAtomValue(dictationAtom, (view) => composerPhase(view, target));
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
  const dictating = useAtomValue(dictationAtom, (view) =>
    view.jobs.some(({ target }) => target === draftKey) ? view : null,
  );
  const spoken = useMemo(
    () => dictating?.jobs.filter(({ target }) => target === draftKey) ?? [],
    [dictating, draftKey],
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
        pin: (id, order) => {
          const view = editor.current;
          if (!view) return { before: "", after: "" };
          view.dispatch(pinDictation(view.state, { id, order }));
          return dictationContext(view.state);
        },
        insert: (id, order, text) => {
          const view = editor.current;
          if (!view) return false;
          const insert = insertDictation(view.state, text, { id, order });
          view.dispatch(insert ?? { effects: placed.of({ id, order }) });
          return !!insert;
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
      data-dictation={dictating ? composerPhase(dictating, draftKey) : undefined}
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
