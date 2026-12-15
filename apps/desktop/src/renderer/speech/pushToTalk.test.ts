import { ThreadId } from "@hephaistos/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Dictation } from "./dictation.ts";
import { bindPushToTalk, pushToTalk, up, type Hold, type KeyInput } from "./pushToTalk.ts";

const down = (code: string, timeStamp: number, repeat = false): KeyInput => ({
  type: "keydown",
  code,
  timeStamp,
  repeat,
});
const release = (code: string, timeStamp: number): KeyInput => ({
  type: "keyup",
  code,
  timeStamp,
  repeat: false,
});
const blur: KeyInput = { type: "blur" };
const elapsed: KeyInput = { type: "elapsed" };

function play(sequence: readonly KeyInput[]) {
  let hold: Hold = up;
  return sequence.map((input) => {
    const step = pushToTalk(hold, input);
    hold = step.hold;
    return step.action ?? (step.prevent ? "prevent" : "-");
  });
}

describe("pushToTalk", () => {
  it("starts once Right Alt is held past the pending window, and releases on its keyup", () => {
    expect(play([down("AltRight", 100), elapsed, release("AltRight", 900)])).toEqual([
      "-",
      "start",
      "release",
    ]);
    expect(pushToTalk({ key: "held", since: 100 }, release("AltRight", 900)).prevent).toBe(true);
  });

  it("starts nothing for a Right Alt tap shorter than the pending window", () => {
    expect(play([down("AltRight", 100), release("AltRight", 160), elapsed])).toEqual([
      "-",
      "prevent",
      "-",
    ]);
  });

  it("ignores the Control keys that an AltGr layout adds around Right Alt", () => {
    expect(
      play([
        down("ControlLeft", 100),
        down("AltRight", 100),
        elapsed,
        down("ControlLeft", 600, true),
        down("AltRight", 600, true),
        release("ControlLeft", 900),
        release("AltRight", 900),
      ]),
    ).toEqual(["-", "-", "start", "-", "-", "-", "release"]);
  });

  it("ignores an AltGr Control key that arrives after Right Alt with the same time stamp", () => {
    expect(
      play([down("AltRight", 100), down("ControlLeft", 100), elapsed, release("AltRight", 700)]),
    ).toEqual(["-", "-", "start", "release"]);
  });

  it("lets AltGr characters through without starting a dictation", () => {
    const sequence = [
      down("ControlLeft", 100),
      down("AltRight", 100),
      down("Digit0", 220),
      release("Digit0", 300),
      down("Digit2", 380),
      elapsed,
      release("Digit2", 450),
      release("ControlLeft", 520),
      release("AltRight", 520),
    ];
    expect(play(sequence)).toEqual(["-", "-", "-", "-", "-", "-", "-", "-", "prevent"]);
    expect(pushToTalk({ key: "pending", since: 100 }, down("Digit0", 220)).prevent).toBe(false);
  });

  it("starts nothing when Right Alt is the Alt of a shortcut", () => {
    expect(
      play([down("AltRight", 100), down("Tab", 180), elapsed, release("AltRight", 400)]),
    ).toEqual(["-", "-", "-", "prevent"]);
  });

  it("cancels when another key goes down after the start, a real Control press included", () => {
    expect(
      play([down("AltRight", 100), elapsed, down("ControlLeft", 400), release("AltRight", 800)]),
    ).toEqual(["-", "start", "cancel", "prevent"]);
    expect(
      play([down("AltRight", 100), elapsed, down("Escape", 400), release("AltRight", 800)]),
    ).toEqual(["-", "start", "cancel", "prevent"]);
  });

  it("releases on Enter after the start and lets Enter through to send", () => {
    expect(
      play([down("AltRight", 100), elapsed, down("Enter", 900), release("AltRight", 950)]),
    ).toEqual(["-", "start", "release", "prevent"]);
    expect(pushToTalk({ key: "held", since: 100 }, down("Enter", 900)).prevent).toBe(false);
    expect(play([down("AltRight", 100), elapsed, down("NumpadEnter", 900)])).toEqual([
      "-",
      "start",
      "release",
    ]);
  });

  it("treats a window blur while held as a release, and drops a pending press", () => {
    expect(play([down("AltRight", 100), elapsed, blur, release("AltRight", 900)])).toEqual([
      "-",
      "start",
      "release",
      "-",
    ]);
    expect(play([down("AltRight", 100), blur, elapsed])).toEqual(["-", "-", "-"]);
    expect(play([blur])).toEqual(["-"]);
  });

  it("does not start on Left Alt or on a key repeat that arrives without its first press", () => {
    expect(play([down("AltLeft", 100), elapsed, release("AltLeft", 400)])).toEqual(["-", "-", "-"]);
    expect(play([down("AltRight", 100, true), elapsed, release("AltRight", 400)])).toEqual([
      "-",
      "-",
      "-",
    ]);
  });

  it("starts again after a full release", () => {
    expect(
      play([
        down("AltRight", 100),
        elapsed,
        release("AltRight", 500),
        down("AltRight", 900),
        elapsed,
        release("AltRight", 1300),
      ]),
    ).toEqual(["-", "start", "release", "-", "start", "release"]);
  });
});

const thread = ThreadId.make(crypto.randomUUID());

/** A window with one focused composer, and the surfaces that are open over it. */
function page(open: readonly string[] = []) {
  const listeners = new Map<string, (event: unknown) => void>();
  const field = { focus: () => undefined, contains: () => true };
  const editor = { dataset: { promptEditor: thread }, querySelector: () => field };
  vi.stubGlobal("window", {
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
    removeEventListener: () => undefined,
  });
  vi.stubGlobal("document", {
    activeElement: {
      closest: (selector: string) => (selector === "[data-prompt-editor]" ? editor : null),
    },
    querySelector: (selector: string) => (open.some((role) => selector.includes(role)) ? {} : null),
    querySelectorAll: () => [],
  });
  const calls: string[] = [];
  const dictation = new Dictation(
    {
      now: () => 0,
      delay: () => Promise.resolve(),
      dictate: () => Stream.empty,
      send: () => Effect.void,
      finish: () => Effect.void,
      warm: Effect.void,
      prepare: () => Promise.resolve(),
      capture: () => Promise.reject(new Error("No microphone in a test.")),
      model: () => "ready",
      words: () => [],
      cleaner: () => "off",
      clean: () => Effect.succeed(""),
      keep: () => undefined,
    },
    () => undefined,
  );
  dictation.attach(thread, { pin: () => ({ before: "", after: "" }), insert: () => true });
  vi.spyOn(dictation, "start").mockImplementation((target) => calls.push("start " + target));
  vi.spyOn(dictation, "release").mockImplementation(() => calls.push("release"));
  vi.spyOn(dictation, "drop").mockImplementation(() => calls.push("drop"));
  vi.spyOn(dictation, "escape").mockImplementation((target) => {
    calls.push("escape " + target);
    return true;
  });
  const unbind = bindPushToTalk(dictation);
  const press = (type: "keydown" | "keyup", code: string, key: string, timeStamp: number) => {
    const event = {
      code,
      key,
      timeStamp,
      repeat: false,
      prevented: false,
      preventDefault() {
        event.prevented = true;
      },
      stopPropagation: () => undefined,
    };
    listeners.get(type)?.(event);
    return event;
  };
  return { calls, press, unbind };
}

describe("bindPushToTalk", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("drops only the press's own recording when an AltGr character follows a long hold", () => {
    vi.useFakeTimers();
    const p = page();
    p.press("keydown", "ControlLeft", "Control", 100);
    p.press("keydown", "AltRight", "AltGraph", 100);
    vi.advanceTimersByTime(250);
    p.press("keydown", "Digit2", "é", 400);
    p.press("keyup", "AltRight", "AltGraph", 500);
    expect(p.calls).toEqual(["start " + thread, "drop"]);
    p.unbind();
  });

  it("escapes the dictation in the focused composer and keeps Esc from the page", () => {
    const p = page();
    const event = p.press("keydown", "Escape", "Escape", 100);
    expect(p.calls).toEqual(["escape " + thread]);
    expect(event.prevented).toBe(true);
    p.unbind();
  });

  it.each(['[role="dialog"]', '[role="alertdialog"]', '[role="menu"]', '[role="listbox"]'])(
    "leaves Esc to an open %s",
    (surface) => {
      const p = page([surface]);
      const event = p.press("keydown", "Escape", "Escape", 100);
      expect(p.calls).toEqual([]);
      expect(event.prevented).toBe(false);
      p.unbind();
    },
  );
});
