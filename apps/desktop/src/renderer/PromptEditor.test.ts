import { history, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { RegistryProvider } from "@effect/atom-react";
import { DictationId, ThreadId } from "@hephaistos/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  DictationStatus,
  DictationText,
  dictationContext,
  dictationPreview,
  insertDictation,
  pinDictation,
  showDictation,
} from "./PromptEditor.tsx";
import { dictationAtom, type Dictating, type DictationView } from "./speech/dictation.ts";

function editor(doc: string, anchor: number, head = anchor) {
  return EditorState.create({ doc, selection: { anchor, head }, extensions: [history()] });
}

function undone(state: EditorState) {
  let result = state;
  undo({
    state,
    dispatch: (transaction) => {
      result = transaction.state;
    },
  });
  return result;
}

function dictated(state: EditorState, text: string) {
  const insert = insertDictation(state, text);
  if (!insert) throw new Error("The composer refused the text.");
  return state.update(insert).state;
}

function typed(state: EditorState, text: string) {
  const at = state.selection.main.head;
  return state.update({
    changes: { from: at, insert: text },
    selection: { anchor: at + text.length },
    userEvent: "input.type",
  }).state;
}

it("inserts at the cursor with a space against the word before it", () => {
  const state = editor("Make the button", 8);
  const next = dictated(state, "big red");
  expect(next.doc.toString()).toBe("Make the big red button");
  expect(next.selection.main.head).toBe("Make the big red".length);
});

it("replaces the selection", () => {
  const state = editor("Fix the bug", 4, 7);
  expect(dictated(state, "this").doc.toString()).toBe("Fix this bug");
});

it("leaves the composer alone when nothing was heard", () => {
  const state = editor("Fix the bug", 4, 7);
  const next = dictated(state, "  ");
  expect(next.doc.toString()).toBe("Fix the bug");
  expect(next.selection.main).toMatchObject({ from: 4, to: 7 });
});

it("leaves a read-only composer alone, so the text can go to its draft", () => {
  const state = EditorState.create({
    doc: "Make the button",
    selection: { anchor: 15 },
    extensions: [EditorState.readOnly.of(true)],
  });
  expect(insertDictation(state, "bigger and red.")).toBeUndefined();
});

it("undoes the dictated text in one step, apart from the typing around it", () => {
  let state = typed(editor("", 0), "Make");
  state = dictated(state, "it pop");
  state = typed(state, "!");
  expect(state.doc.toString()).toBe("Make it pop!");
  state = undone(state);
  expect(state.doc.toString()).toBe("Make it pop");
  state = undone(state);
  expect(state.doc.toString()).toBe("Make");
});

it("gives cleanup the text around the selection it will replace", () => {
  expect(dictationContext(editor("Fix the bug now", 4, 7))).toEqual({
    before: "Fix ",
    after: " bug now",
  });
});

it("gives cleanup at most 1,500 characters on each side of the cursor", () => {
  const doc = "b".repeat(5_000) + "a".repeat(2_000);
  const { before, after } = dictationContext(editor(doc, 5_000));
  expect(before).toBe("b".repeat(1_500));
  expect(after).toBe("a".repeat(1_500));
});

it("announces listening, transcribing and cleaning up for its own composer only", () => {
  const thread = ThreadId.make(crypto.randomUUID());
  const preview = { committed: "", tentative: "" };
  const id = DictationId.make(crypto.randomUUID());
  const job = (phase: Dictating["phase"], target = thread): DictationView => ({
    jobs: [{ id, phase, target, preview }],
    failure: null,
  });
  const announced = (view: DictationView) =>
    renderToStaticMarkup(
      createElement(
        RegistryProvider,
        { initialValues: [[dictationAtom, view]] },
        createElement(DictationStatus, { target: thread }),
      ),
    ).match(/role="status"[^>]*>(.*?)<\/span>/)?.[1];
  expect(announced(job("starting"))).toBe("Listening");
  expect(announced(job("recording"))).toBe("Listening");
  expect(announced(job("finishing"))).toBe("Transcribing");
  expect(announced(job("cleaning"))).toBe("Cleaning up");
  expect(announced({ jobs: [], failure: null })).toBe("");
  const other = ThreadId.make(crypto.randomUUID());
  expect(announced(job("recording", other))).toBe("");
});

describe("dictated text that waits for cleanup", () => {
  const one = DictationId.make(crypto.randomUUID());
  const two = DictationId.make(crypto.randomUUID());

  function composer(doc: string, anchor: number, head = anchor) {
    return EditorState.create({
      doc,
      selection: { anchor, head },
      extensions: [history(), dictationPreview],
    });
  }

  const pinned = (state: EditorState, id: DictationId, order: number) =>
    state.update(pinDictation(state, { id, order })).state;

  function placed(state: EditorState, id: DictationId, order: number, text: string) {
    const insert = insertDictation(state, text, { id, order });
    if (!insert) throw new Error("The composer refused the text.");
    return state.update(insert).state;
  }

  const typedAt = (state: EditorState, at: number, text: string) =>
    state.update({
      changes: { from: at, insert: text },
      selection: { anchor: at + text.length },
      userEvent: "input.type",
    }).state;

  function widgets(state: EditorState) {
    const shown: Array<{ at: number; phase: string }> = [];
    for (const source of state.facet(EditorView.decorations)) {
      if (typeof source === "function") continue;
      source.between(0, state.doc.length, (from, _to, decoration) => {
        const widget: unknown = decoration.spec.widget;
        if (widget instanceof DictationText) shown.push({ at: from, phase: widget.spoken.phase });
      });
    }
    return shown;
  }

  it("inserts nothing and drops the pin when cleanup leaves no text", () => {
    const state = placed(pinned(composer("Make the button", 8), one, 1), one, 1, "");
    expect(state.doc.toString()).toBe("Make the button");
    expect(state.selection.main.head).toBe(8);
    expect(state.field(dictationPreview).pins.has(one)).toBe(false);
  });

  it("goes where the transcript arrived, though the cursor moved and text was typed elsewhere", () => {
    let state = pinned(composer("Make the button", 8), one, 1);
    state = typedAt(state, 15, " now");
    state = placed(state, one, 1, "big red");
    expect(state.doc.toString()).toBe("Make the big red button now");
    expect(state.selection.main.head).toBe(state.doc.length);
  });

  it("goes before text typed at its place, and leaves the cursor after that typing", () => {
    let state = pinned(composer("Fix ", 4), one, 1);
    state = typedAt(state, 4, "now");
    state = placed(state, one, 1, "it");
    expect(state.doc.toString()).toBe("Fix it now");
    expect(state.selection.main.head).toBe("Fix it now".length);
  });

  it("moves the cursor past the text when the cursor still sits at its place", () => {
    const state = placed(pinned(composer("Make the button", 8), one, 1), one, 1, "big red");
    expect(state.doc.toString()).toBe("Make the big red button");
    expect(state.selection.main.head).toBe("Make the big red".length);
  });

  it.each([
    ["the first", [one, two]],
    ["the second", [two, one]],
  ])("keeps two texts at one place in dictation order when %s cleans first", (_case, ids) => {
    let state = pinned(pinned(composer("Make the button", 8), one, 1), two, 2);
    const words = new Map([
      [one, { order: 1, text: "big" }],
      [two, { order: 2, text: "red" }],
    ]);
    for (const id of ids) {
      const { order, text } = words.get(id)!;
      state = placed(state, id, order, text);
    }
    expect(state.doc.toString()).toBe("Make the big red button");
    expect(state.selection.main.head).toBe("Make the big red".length);
  });

  it("replaces the selection it was pinned to, unless that text changed meanwhile", () => {
    const state = pinned(composer("Fix the bug", 4, 7), one, 1);
    expect(placed(state, one, 1, "this").doc.toString()).toBe("Fix this bug");

    const retyped = state.update({
      changes: { from: 4, to: 7, insert: "a" },
      selection: { anchor: 5 },
      userEvent: "input.type",
    }).state;
    const next = placed(retyped, one, 1, "this");
    expect(next.doc.toString()).toBe("Fix this a bug");
    expect(next.selection.main.head).toBe("Fix this a".length);
  });

  it("draws a text that cleans at its place and a recording at the cursor", () => {
    const preview = { committed: "big", tentative: "" };
    const target = ThreadId.make(crypto.randomUUID());
    let state = pinned(composer("Make the button", 8), one, 1);
    state = state.update({
      selection: { anchor: 15 },
      effects: showDictation.of([
        { id: one, phase: "cleaning", target, preview },
        { id: two, phase: "recording", target, preview },
      ]),
    }).state;
    expect(widgets(state)).toEqual([
      { at: 8, phase: "cleaning" },
      { at: 15, phase: "recording" },
    ]);
    state = placed(state, one, 1, "big");
    expect(widgets(state)).toEqual([{ at: 19, phase: "recording" }]);
  });
});
