import { history, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { RegistryProvider } from "@effect/atom-react";
import { ThreadId } from "@hephaistos/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { DictationStatus, dictationContext, insertDictation } from "./PromptEditor.tsx";
import { dictationAtom, type DictationView } from "./speech/dictation.ts";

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

it("gives cleanup at most 4,000 characters before the cursor and 1,000 after it", () => {
  const doc = "b".repeat(5_000) + "a".repeat(2_000);
  const { before, after } = dictationContext(editor(doc, 5_000));
  expect(before).toBe("b".repeat(4_000));
  expect(after).toBe("a".repeat(1_000));
});

it("announces listening, transcribing and cleaning up for its own composer only", () => {
  const thread = ThreadId.make(crypto.randomUUID());
  const preview = { committed: "", tentative: "" };
  const announced = (view: DictationView) =>
    renderToStaticMarkup(
      createElement(
        RegistryProvider,
        { initialValues: [[dictationAtom, view]] },
        createElement(DictationStatus, { target: thread }),
      ),
    ).match(/role="status"[^>]*>(.*?)<\/span>/)?.[1];
  expect(announced({ phase: "starting", target: thread, preview })).toBe("Listening");
  expect(announced({ phase: "recording", target: thread, preview })).toBe("Listening");
  expect(announced({ phase: "finishing", target: thread, preview })).toBe("Transcribing");
  expect(announced({ phase: "cleaning", target: thread, preview })).toBe("Cleaning up");
  expect(announced({ phase: "idle", failure: null })).toBe("");
  const other = ThreadId.make(crypto.randomUUID());
  expect(announced({ phase: "recording", target: other, preview })).toBe("");
});
