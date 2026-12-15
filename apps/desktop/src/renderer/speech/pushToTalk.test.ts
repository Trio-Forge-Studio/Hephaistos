import { describe, expect, it } from "vitest";
import { pushToTalk, up, type Hold, type KeyInput } from "./pushToTalk.ts";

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
