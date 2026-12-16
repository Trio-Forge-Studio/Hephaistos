import {
  cleanupWaitMs,
  ProjectId,
  SpeechError,
  ThreadId,
  type CleanupDictationInput,
  type DictationId,
  type DictationUpdate,
  type SpeechModelState,
} from "@hephaistos/contracts";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Queue from "effect/Queue";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { draftMessage, projectPanels, type DraftKey } from "../drafts.ts";
import { MicrophoneError, type Capture } from "./capture.ts";
import {
  composerPhase,
  Dictation,
  keepDictation,
  quiet,
  spaceDictation,
  type Cleaner,
  type ComposerContext,
  type DictationDriver,
  type DictationView,
  type SpeechFailure,
} from "./dictation.ts";

const thread = ThreadId.make(crypto.randomUUID());
const other = ThreadId.make(crypto.randomUUID());

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

class Microphone {
  stopped = false;
  readonly emit: (pcm: string) => void;
  readonly #open: (capture: Capture) => void;
  readonly refuse: (error: MicrophoneError) => void;

  constructor(
    emit: (pcm: string) => void,
    open: (capture: Capture) => void,
    refuse: (error: MicrophoneError) => void,
  ) {
    this.emit = emit;
    this.#open = open;
    this.refuse = refuse;
  }

  open() {
    this.#open({
      level: () => 0.5,
      stop: () => {
        if (!this.stopped) this.emit("tail");
        this.stopped = true;
        return Promise.resolve();
      },
    });
  }
}

function rig({
  refuseAudio = false,
  holdTail = false,
  model = "ready",
  editable = true,
  cleaner = "off",
  context = { before: "", after: "" },
}: {
  refuseAudio?: boolean;
  holdTail?: boolean;
  model?: SpeechModelState["state"] | "unknown";
  editable?: boolean;
  cleaner?: Cleaner;
  context?: ComposerContext;
} = {}) {
  let now = 0;
  let prepared = 0;
  const tails: Array<() => void> = [];
  const timeouts: Array<() => void> = [];
  const waits: number[] = [];
  const cleanups: CleanupDictationInput[] = [];
  const answers: Array<Deferred.Deferred<string, SpeechFailure>> = [];
  const views: DictationView[] = [];
  const inserted: string[] = [];
  const kept: string[] = [];
  const composer: string[] = [];
  const server: string[] = [];
  const streams: Array<Queue.Queue<DictationUpdate, SpeechError | Cause.Done>> = [];
  const microphones: Microphone[] = [];
  const orders = new Map<DictationId, number>();
  const driver: DictationDriver = {
    now: () => now,
    delay: (ms) =>
      ms >= cleanupWaitMs(0)
        ? new Promise<void>((resolve) => {
            waits.push(ms);
            timeouts.push(resolve);
          })
        : holdTail
          ? new Promise<void>((resolve) => tails.push(resolve))
          : Promise.resolve(),
    dictate: () => {
      const updates = Effect.runSync(Queue.unbounded<DictationUpdate, SpeechError | Cause.Done>());
      streams.push(updates);
      server.push("dictate");
      return Stream.fromQueue(updates).pipe(
        Stream.onExit((exit) =>
          Effect.sync(() => {
            if (Exit.hasInterrupts(exit)) server.push("interrupted");
          }),
        ),
      );
    },
    send: (_id, pcm) =>
      refuseAudio
        ? Effect.fail(new SpeechError({ reason: "unknown-dictation", detail: "gone" }))
        : Effect.sync(() => {
            server.push("audio " + pcm);
          }),
    finish: () =>
      Effect.sync(() => {
        server.push("finish");
      }),
    warm: Effect.void,
    prepare: () => {
      prepared += 1;
      return Promise.resolve();
    },
    capture: (onChunk) =>
      new Promise((resolve, reject) => {
        microphones.push(new Microphone(onChunk, resolve, reject));
      }),
    model: () => (model === "unknown" ? undefined : model),
    words: () => ["Roblox", "Hephaistos"],
    cleaner: () => cleaner,
    clean: (input) => {
      cleanups.push(input);
      const answer = Deferred.makeUnsafe<string, SpeechFailure>();
      answers.push(answer);
      return Deferred.await(answer).pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            server.push("cleanup interrupted");
          }),
        ),
      );
    },
    keep: (target, text) => {
      expect(target).toBe(thread);
      kept.push(text);
      composer.push("kept " + text);
    },
  };
  const dictation = new Dictation(driver, (view) => views.push(view));
  const detach = dictation.attach(thread, {
    pin: (id, order) => {
      orders.set(id, order);
      composer.push("pinned " + order);
      return context;
    },
    insert: (id, order, text) => {
      if (!editable) return false;
      inserted.push(text);
      composer.push(
        "inserted " + text + (orders.has(id) ? " at pin " + orders.get(id) : " at the cursor"),
      );
      expect(orders.get(id) ?? order).toBe(order);
      return true;
    },
  });
  const otherText: string[] = [];
  dictation.attach(other, {
    pin: () => ({ before: "", after: "" }),
    insert: (_id, _order, text) => otherText.push(text) > 0,
  });
  const latest = <A>(items: readonly A[]) => {
    const item = items.at(-1);
    if (item === undefined) throw new Error("Nothing was recorded yet.");
    return item;
  };
  const stream = () => latest(streams);
  const view = () => latest(views);
  return {
    dictation,
    detach,
    inserted,
    otherText,
    kept,
    composer,
    submit: () => composer.push("sent"),
    server,
    microphones,
    prepared: () => prepared,
    endTail: () => tails.shift()?.(),
    cleanups,
    clean: (text: string, index = answers.length - 1) =>
      Deferred.doneUnsafe(answers[index]!, Effect.succeed(text)),
    refuseCleanup: (error: SpeechError) => Deferred.doneUnsafe(latest(answers), Effect.fail(error)),
    timeOut: () => timeouts.shift()?.(),
    waits,
    view,
    phase: (target: DraftKey = thread) => composerPhase(view(), target),
    phases: (target: DraftKey = thread) =>
      views
        .map((each) => composerPhase(each, target))
        .filter((phase, i, all) => phase !== all[i - 1]),
    microphone: () => latest(microphones),
    wait: (ms: number) => {
      now += ms;
    },
    say: (update: DictationUpdate) => Queue.offerUnsafe(stream(), update),
    sayTo: (index: number, update: DictationUpdate) => Queue.offerUnsafe(streams[index]!, update),
    end: () => Queue.endUnsafe(stream()),
    endStream: (index: number) => Queue.endUnsafe(streams[index]!),
    fail: (error: SpeechError) => Queue.failCauseUnsafe(stream(), Cause.fail(error)),
  };
}

const listening: DictationUpdate = { kind: "listening", device: { name: "RTX", kind: "gpu" } };

describe("Dictation", () => {
  it("sends audio in order once the model listens, then inserts the final text", async () => {
    const t = rig();
    t.dictation.start(thread);
    expect(t.phase()).toBe("starting");
    t.microphone().open();
    await settle();
    t.microphone().emit("a");
    await settle();
    expect(t.server).toEqual(["dictate"]);

    t.say(listening);
    t.microphone().emit("b");
    t.say({ kind: "preview", committed: "Hello", tentative: " wor" });
    await settle();
    expect(t.server).toEqual(["dictate", "audio a", "audio b"]);
    expect(t.view()).toEqual({
      jobs: [
        {
          id: expect.any(String),
          phase: "recording",
          target: thread,
          preview: { committed: "Hello", tentative: " wor" },
        },
      ],
      failure: null,
    });
    expect(t.dictation.level()).toBe(0.5);

    t.wait(1200);
    t.dictation.release();
    expect(t.phase()).toBe("finishing");
    await settle();
    expect(t.microphone().stopped).toBe(true);
    expect(t.server).toEqual(["dictate", "audio a", "audio b", "audio tail", "finish"]);

    t.say({ kind: "final", text: "Hello world." });
    t.end();
    await settle();
    expect(t.inserted).toEqual(["Hello world."]);
    expect(t.view()).toEqual(quiet);
    expect(t.phases()).toEqual(["starting", "recording", "finishing", "idle"]);
  });

  it("cancels a tap under 250 ms with no speech, without asking for text", async () => {
    const t = rig();
    t.dictation.start(thread);
    t.microphone().open();
    await settle();
    t.wait(120);
    t.dictation.release();
    await settle();
    expect(t.view()).toEqual(quiet);
    expect(t.server).toEqual(["dictate", "interrupted"]);
    expect(t.microphone().stopped).toBe(true);
    expect(t.inserted).toEqual([]);
  });

  it("finishes a short press that already has speech", async () => {
    const t = rig();
    t.dictation.start(thread);
    t.microphone().open();
    t.say(listening);
    t.say({ kind: "preview", committed: "", tentative: "Yes" });
    await settle();
    t.wait(150);
    t.dictation.release();
    await settle();
    expect(t.phase()).toBe("finishing");
    expect(t.server.at(-1)).toBe("finish");
  });

  it("cancels a release that comes before the microphone opens, and stops it when it opens", async () => {
    const t = rig();
    t.dictation.start(thread);
    t.wait(400);
    t.dictation.release();
    await settle();
    expect(t.view()).toEqual(quiet);
    expect(t.server).toEqual(["dictate", "interrupted"]);

    t.microphone().open();
    await settle();
    expect(t.microphone().stopped).toBe(true);
    expect(t.view()).toEqual(quiet);
    expect(t.server).toEqual(["dictate", "interrupted"]);
  });

  it.each([
    ["recording", false],
    ["finishing", true],
  ])("fails in plain words when the stream ends early while %s", async (_phase, released) => {
    const t = rig();
    t.dictation.start(thread);
    t.microphone().open();
    t.say(listening);
    await settle();
    t.wait(800);
    if (released) t.dictation.release();
    t.end();
    await settle();
    expect(t.view()).toEqual({
      jobs: [],
      failure: {
        target: thread,
        reason: "engine",
        message: "Dictation stopped before any text came back. Try again.",
      },
    });
    expect(t.microphone().stopped).toBe(true);
    expect(t.inserted).toEqual([]);
  });

  it.each([
    ["missing", "The voice model isn't downloaded. Download it in Settings to dictate."],
    ["failed", "The voice model isn't downloaded. Download it in Settings to dictate."],
    ["downloading", "The voice model isn't ready yet. Finish its download in Settings."],
  ] as const)(
    "opens no microphone and no server dictation when the model is %s",
    async (model, message) => {
      const t = rig({ model });
      t.dictation.start(thread);
      await settle();
      expect(t.view()).toEqual({
        jobs: [],
        failure: { target: thread, reason: "model", message },
      });
      expect(t.microphones).toEqual([]);
      expect(t.server).toEqual([]);
    },
  );

  it("opens nothing while the model status is still unknown", async () => {
    const t = rig({ model: "unknown" });
    t.dictation.start(thread);
    await settle();
    expect(t.view()).toMatchObject({ jobs: [], failure: { target: thread } });
    expect(t.microphones).toEqual([]);
    expect(t.server).toEqual([]);
  });

  it("explains in the composer when the server says the model is missing", async () => {
    const t = rig();
    t.dictation.start(thread);
    t.fail(new SpeechError({ reason: "model-missing", detail: "No model" }));
    await settle();
    expect(t.view()).toMatchObject({ jobs: [], failure: { target: thread, reason: "model" } });

    t.microphone().open();
    await settle();
    expect(t.microphone().stopped).toBe(true);
  });

  it("explains a busy engine", async () => {
    const t = rig();
    t.dictation.start(thread);
    t.microphone().open();
    t.fail(new SpeechError({ reason: "busy", detail: "Another dictation" }));
    await settle();
    expect(t.view()).toMatchObject({ failure: { reason: "busy" } });
    expect(t.microphone().stopped).toBe(true);
  });

  it("reports a denied microphone and interrupts the stream", async () => {
    const t = rig();
    t.dictation.start(thread);
    t.microphone().refuse(
      new MicrophoneError({ reason: "denied", detail: "Allow the microphone." }),
    );
    await settle();
    expect(t.view()).toMatchObject({
      jobs: [],
      failure: { target: thread, reason: "microphone", message: "Allow the microphone." },
    });
    expect(t.server).toEqual(["dictate", "interrupted"]);
  });

  it("fails when the server refuses the audio", async () => {
    const t = rig({ refuseAudio: true });
    t.dictation.start(thread);
    t.microphone().open();
    t.say(listening);
    t.microphone().emit("a");
    await settle();
    expect(t.view()).toMatchObject({
      jobs: [],
      failure: { reason: "engine", message: "The speech engine lost this dictation. Try again." },
    });
    expect(t.microphone().stopped).toBe(true);
  });

  it("keeps recording for the tail after the release, then finishes", async () => {
    const t = rig({ holdTail: true });
    t.dictation.start(thread);
    t.microphone().open();
    t.say(listening);
    await settle();
    t.wait(1000);
    t.dictation.release();
    expect(t.phase()).toBe("finishing");
    t.microphone().emit("last syllable");
    await settle();
    expect(t.microphone().stopped).toBe(false);
    expect(t.server).toEqual(["dictate", "audio last syllable"]);

    t.endTail();
    await settle();
    expect(t.microphone().stopped).toBe(true);
    expect(t.server).toEqual(["dictate", "audio last syllable", "audio tail", "finish"]);
  });

  it("cancels on Esc during the tail at once, without finishing", async () => {
    const t = rig({ holdTail: true });
    t.dictation.start(thread);
    t.microphone().open();
    t.say(listening);
    await settle();
    t.wait(1000);
    t.dictation.release();
    expect(t.dictation.escape(thread)).toBe(true);
    expect(t.microphone().stopped).toBe(true);
    expect(t.view()).toEqual(quiet);

    t.endTail();
    await settle();
    expect(t.server).toEqual(["dictate", "interrupted"]);
    expect(t.inserted).toEqual([]);
  });

  it("prepares the microphone pipeline when it warms the model", () => {
    const t = rig();
    t.dictation.warm();
    expect(t.prepared()).toBe(1);
  });

  it("cancels on Esc: interrupts the stream, stops the microphone and drops late text", async () => {
    const t = rig();
    t.dictation.start(thread);
    t.microphone().open();
    t.say(listening);
    await settle();
    t.wait(1000);
    expect(t.dictation.escape(undefined)).toBe(true);
    await settle();
    expect(t.view()).toEqual(quiet);
    expect(t.server).toEqual(["dictate", "interrupted"]);
    expect(t.microphone().stopped).toBe(true);

    t.say({ kind: "final", text: "Too late." });
    await settle();
    expect(t.inserted).toEqual([]);
    expect(t.dictation.escape(thread)).toBe(false);
  });

  it("records a second press during finishing at once, and sends its audio after the first text", async () => {
    const t = rig({ holdTail: true });
    t.dictation.start(thread);
    t.microphone().open();
    t.say(listening);
    await settle();
    t.wait(2000);
    t.dictation.release();
    const first = t.microphone();
    t.dictation.start(thread);
    await settle();
    expect(first.stopped).toBe(true);
    expect(t.server).toEqual(["dictate", "audio tail", "finish"]);
    expect(t.microphones).toHaveLength(2);
    expect(t.view().jobs.map(({ phase }) => phase)).toEqual(["finishing", "starting"]);

    t.microphone().open();
    t.microphone().emit("early words");
    await settle();
    expect(t.phase()).toBe("recording");
    expect(t.server.filter((call) => call === "dictate")).toHaveLength(1);

    t.say({ kind: "final", text: "First sentence." });
    t.end();
    await settle();
    expect(t.inserted).toEqual(["First sentence."]);
    expect(t.server.filter((call) => call === "dictate")).toHaveLength(2);
    t.say(listening);
    t.say({ kind: "preview", committed: "Second", tentative: "" });
    await settle();
    expect(t.server.at(-1)).toBe("audio early words");
    t.wait(1000);
    t.dictation.release();
    t.say({ kind: "final", text: "Second sentence." });
    await settle();
    expect(t.inserted).toEqual(["First sentence.", "Second sentence."]);
  });

  it("drops a second press that is only a tap, and still inserts the first text", async () => {
    const t = rig();
    t.dictation.start(thread);
    t.microphone().open();
    t.say(listening);
    await settle();
    t.wait(2000);
    t.dictation.release();
    t.dictation.start(thread);
    t.dictation.release();
    t.say({ kind: "final", text: "Only this." });
    t.end();
    await settle();
    expect(t.inserted).toEqual(["Only this."]);
    expect(t.view()).toEqual(quiet);
    expect(t.server.filter((call) => call === "dictate")).toHaveLength(1);
  });

  it("cancels on Esc only the second recording, not the first one that finishes", async () => {
    const t = rig();
    t.dictation.start(thread);
    t.microphone().open();
    t.say(listening);
    await settle();
    t.wait(2000);
    t.dictation.release();
    t.dictation.start(thread);
    t.microphone().open();
    await settle();
    expect(t.dictation.escape(thread)).toBe(true);
    t.say({ kind: "final", text: "Kept." });
    t.end();
    await settle();
    expect(t.inserted).toEqual(["Kept."]);
    expect(t.view()).toEqual(quiet);
    expect(t.server.filter((call) => call === "dictate")).toHaveLength(1);
  });

  it("finishes a recording started with the button when Right Alt is pressed", async () => {
    const t = rig();
    t.dictation.toggle(thread);
    t.microphone().open();
    t.say(listening);
    t.say({ kind: "preview", committed: "Make it", tentative: " red" });
    await settle();
    t.wait(3000);
    t.dictation.start(thread);
    await settle();
    expect(t.phase()).toBe("finishing");
    expect(t.server.at(-1)).toBe("finish");
    expect(t.microphones).toHaveLength(1);

    t.dictation.release();
    t.say({ kind: "final", text: "Make it red." });
    await settle();
    expect(t.inserted).toEqual(["Make it red."]);
  });

  it("toggles from the button: the first click starts, the second inserts", async () => {
    const t = rig();
    t.dictation.toggle(thread);
    t.microphone().open();
    t.say(listening);
    await settle();
    t.wait(900);
    t.dictation.toggle(thread);
    expect(t.phase()).toBe("finishing");
    t.dictation.toggle(thread);
    expect(t.phase()).toBe("finishing");
    await settle();
    expect(t.microphones).toHaveLength(1);
    t.say({ kind: "final", text: "Done" });
    await settle();
    expect(t.inserted).toEqual(["Done"]);
  });

  it("stops the recording in one composer and starts in another on a click there", async () => {
    const t = rig({ holdTail: true });
    t.dictation.toggle(thread);
    t.microphone().open();
    t.say(listening);
    await settle();
    t.wait(900);
    t.dictation.toggle(other);
    await settle();
    expect(t.microphones[0]?.stopped).toBe(true);
    expect(t.phase()).toBe("finishing");
    expect(t.phase(other)).toBe("starting");
  });

  it("ignores composers it does not know", () => {
    const t = rig();
    t.dictation.start(ThreadId.make(crypto.randomUUID()));
    expect(t.server).toEqual([]);
    expect(t.microphones).toEqual([]);
  });

  it("keeps dictating when its composer closes, and writes the text to its draft", async () => {
    const t = rig();
    t.dictation.start(thread);
    t.microphone().open();
    t.say(listening);
    t.say({ kind: "preview", committed: "Switch", tentative: " tabs" });
    await settle();
    t.detach();
    await settle();
    expect(t.phase()).toBe("recording");
    expect(t.microphone().stopped).toBe(false);

    t.wait(1500);
    t.dictation.release();
    t.say({ kind: "final", text: "Switch tabs." });
    await settle();
    expect(t.server).not.toContain("interrupted");
    expect(t.inserted).toEqual([]);
    expect(t.kept).toEqual(["Switch tabs."]);
  });

  it("inserts the text into the composer that opens again for the same draft", async () => {
    const t = rig();
    t.dictation.start(thread);
    t.microphone().open();
    t.say(listening);
    await settle();
    t.detach();
    const reopened: string[] = [];
    t.dictation.attach(thread, {
      pin: () => ({ before: "", after: "" }),
      insert: (_id, _order, text) => reopened.push(text) > 0,
    });
    t.wait(1500);
    t.dictation.release();
    t.say({ kind: "final", text: "Back again." });
    await settle();
    expect(reopened).toEqual(["Back again."]);
    expect(t.kept).toEqual([]);
  });

  it("clears a failure when dismissed or when the next dictation starts in its composer", async () => {
    const t = rig();
    t.dictation.start(thread);
    t.fail(new SpeechError({ reason: "engine", detail: "Dictation is not built yet." }));
    await settle();
    expect(t.view()).toMatchObject({
      failure: { message: "The speech engine failed: Dictation is not built yet." },
    });
    t.dictation.dismiss();
    expect(t.view()).toEqual(quiet);

    t.dictation.start(thread);
    t.fail(new SpeechError({ reason: "engine", detail: "Again" }));
    await settle();
    t.dictation.start(other);
    expect(t.view().failure).toMatchObject({ target: thread });
    t.dictation.escape(other);
    t.dictation.start(thread);
    expect(t.view()).toMatchObject({ jobs: [{ phase: "starting" }], failure: null });
  });

  it("says which composers still wait for dictated text", async () => {
    const t = rig({ cleaner: sonnet });
    expect(t.dictation.pending(thread)).toBe(false);
    t.dictation.start(thread);
    expect(t.dictation.pending(thread)).toBe(true);
    expect(t.dictation.pending(other)).toBe(false);
    t.microphone().open();
    t.say(listening);
    await settle();
    t.wait(1000);
    t.dictation.release();
    expect(t.dictation.pending(thread)).toBe(true);
    t.say({ kind: "final", text: "hello" });
    await settle();
    expect(t.phase()).toBe("cleaning");
    expect(t.dictation.pending(thread)).toBe(true);
    t.clean("Hello.");
    await settle();
    expect(t.dictation.pending(thread)).toBe(false);
  });
});

describe("Dictation and Enter", () => {
  it("sends after the final text is in when Enter comes while the dictation finishes", async () => {
    const t = rig();
    t.dictation.start(thread);
    t.microphone().open();
    t.say(listening);
    t.say({ kind: "preview", committed: "bigger and", tentative: " red" });
    await settle();
    t.wait(1500);
    t.dictation.release();
    expect(t.dictation.submit(thread, t.submit)).toBe(true);
    await settle();
    expect(t.composer).toEqual([]);

    t.say({ kind: "final", text: "bigger and red." });
    await settle();
    expect(t.composer).toEqual(["inserted bigger and red. at the cursor", "sent"]);
  });

  it("releases a recording when Enter comes, then sends after the final text", async () => {
    const t = rig({ holdTail: true });
    t.dictation.toggle(thread);
    t.microphone().open();
    t.say(listening);
    t.say({ kind: "preview", committed: "Make it pop", tentative: "" });
    await settle();
    t.wait(1500);
    expect(t.dictation.submit(thread, t.submit)).toBe(true);
    expect(t.phase()).toBe("finishing");
    t.endTail();
    await settle();
    expect(t.server.at(-1)).toBe("finish");

    t.say({ kind: "final", text: "Make it pop." });
    await settle();
    expect(t.composer).toEqual(["inserted Make it pop. at the cursor", "sent"]);
  });

  it("sends at once when the composer has no dictation", () => {
    const t = rig();
    expect(t.dictation.submit(thread, t.submit)).toBe(false);
    t.dictation.start(thread);
    expect(t.dictation.submit(other, t.submit)).toBe(false);
  });

  it("does not send when the dictation fails before its text arrives", async () => {
    const t = rig();
    t.dictation.start(thread);
    t.microphone().open();
    t.say(listening);
    await settle();
    t.wait(1500);
    t.dictation.release();
    t.dictation.submit(thread, t.submit);
    t.fail(new SpeechError({ reason: "engine", detail: "Crashed" }));
    await settle();
    expect(t.composer).toEqual([]);
    expect(t.view()).toMatchObject({ jobs: [], failure: { reason: "engine" } });
  });

  it("keeps the final text in the draft when the composer is read-only", async () => {
    const t = rig({ editable: false });
    t.dictation.start(thread);
    t.microphone().open();
    t.say(listening);
    await settle();
    t.wait(1500);
    t.dictation.release();
    t.say({ kind: "final", text: "bigger and red." });
    await settle();
    expect(t.inserted).toEqual([]);
    expect(t.kept).toEqual(["bigger and red."]);
  });
});

const sonnet = { provider: "claude", model: "claude-sonnet-4-5" } as const;

async function heard(t: ReturnType<typeof rig>, text: string, target: DraftKey = thread) {
  t.dictation.start(target);
  t.microphone().open();
  t.say(listening);
  t.say({ kind: "preview", committed: text, tentative: "" });
  await settle();
  t.wait(1500);
  t.dictation.release();
  await settle();
  t.say({ kind: "final", text });
  t.end();
  await settle();
}

describe("Dictation cleanup", () => {
  it("inserts the transcript as heard and asks for no cleanup when cleanup is off", async () => {
    const t = rig();
    await heard(t, "um make it red");
    expect(t.inserted).toEqual(["um make it red"]);
    expect(t.cleanups).toEqual([]);
    expect(t.phases()).not.toContain("cleaning");
  });

  it("asks for no cleanup when nothing was heard", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "   ");
    expect(t.cleanups).toEqual([]);
    expect(t.view()).toEqual(quiet);
  });

  it("pins the text's place, cleans it with the composer text, the dictionary and the model, then inserts it there", async () => {
    const t = rig({ cleaner: sonnet, context: { before: "Fix the ", after: " please" } });
    await heard(t, "um the jump uh button");
    expect(t.view()).toEqual({
      jobs: [
        {
          id: expect.any(String),
          phase: "cleaning",
          target: thread,
          preview: { committed: "um the jump uh button", tentative: "" },
        },
      ],
      failure: null,
    });
    expect(t.cleanups).toEqual([
      {
        transcript: "um the jump uh button",
        before: "Fix the ",
        after: " please",
        words: ["Roblox", "Hephaistos"],
        model: sonnet,
      },
    ]);
    expect(t.composer).toEqual(["pinned 1"]);

    t.clean("the jump button");
    await settle();
    expect(t.composer).toEqual(["pinned 1", "inserted the jump button at pin 1"]);
    expect(t.view()).toEqual(quiet);
    expect(t.phases()).toEqual(["starting", "recording", "finishing", "cleaning", "idle"]);
  });

  it("sends at most the last 1,500 characters before the cursor and the first 1,500 after it", async () => {
    const before = "b".repeat(3_000) + "B".repeat(1_500);
    const after = "A".repeat(1_500) + "a".repeat(3_000);
    const t = rig({ cleaner: sonnet, context: { before, after } });
    await heard(t, "more");
    expect(t.cleanups[0]?.before).toBe("B".repeat(1_500));
    expect(t.cleanups[0]?.after).toBe("A".repeat(1_500));
  });

  it("keeps cleaning when the server stream ends after the final text", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "hello");
    await settle();
    expect(t.phase()).toBe("cleaning");
    t.clean("Hello.");
    await settle();
    expect(t.inserted).toEqual(["Hello."]);
    expect(t.view()).toEqual(quiet);
  });

  it("inserts the transcript as heard and explains when cleanup fails", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "um hello");
    t.refuseCleanup(new SpeechError({ reason: "cleanup", detail: "The model refused." }));
    await settle();
    expect(t.inserted).toEqual(["um hello"]);
    expect(t.view()).toEqual({
      jobs: [],
      failure: {
        target: thread,
        reason: "cleanup",
        message: "Cleanup failed, so the text was inserted as heard: The model refused.",
      },
    });
  });

  it("inserts the transcript as heard when cleanup takes too long, and drops the late answer", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "um hello");
    t.timeOut();
    await settle();
    expect(t.inserted).toEqual(["um hello"]);
    expect(t.view()).toEqual({
      jobs: [],
      failure: {
        target: thread,
        reason: "cleanup",
        message: "Cleanup took too long, so the text was inserted as heard.",
      },
    });
    expect(t.server).toContain("cleanup interrupted");

    t.clean("Hello.");
    await settle();
    expect(t.inserted).toEqual(["um hello"]);
  });

  it("waits for cleanup as long as the server may take for the transcript's length", async () => {
    const t = rig({ cleaner: sonnet });
    const long = "word ".repeat(600).trim();
    await heard(t, long);
    expect(t.cleanups.at(-1)?.transcript).toBe(long);
    expect(t.waits).toEqual([cleanupWaitMs(long.length)]);
    expect(t.waits[0]).toBeGreaterThan(cleanupWaitMs(0));
  });

  it("inserts the transcript as heard and asks for a model when cleanup has none", async () => {
    const t = rig({ cleaner: "no-model" });
    await heard(t, "um hello");
    expect(t.cleanups).toEqual([]);
    expect(t.inserted).toEqual(["um hello"]);
    expect(t.view()).toEqual({
      jobs: [],
      failure: {
        target: thread,
        reason: "cleanup",
        message:
          "Choose a cleanup model in Voice settings to clean up transcripts. The text was inserted as heard.",
      },
    });
  });

  it("inserts the transcript as heard at once on Esc, and drops the late answer", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "um hello");
    expect(t.dictation.escape(thread)).toBe(true);
    expect(t.inserted).toEqual(["um hello"]);
    expect(t.view()).toEqual(quiet);
    await settle();
    expect(t.server).toContain("cleanup interrupted");

    t.clean("Hello.");
    t.timeOut();
    await settle();
    expect(t.inserted).toEqual(["um hello"]);
    expect(t.view()).toEqual(quiet);
  });

  it("leaves a cleanup alone on Esc in another composer", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "um hello");
    expect(t.dictation.escape(other)).toBe(false);
    expect(t.dictation.escape(undefined)).toBe(false);
    expect(t.phase()).toBe("cleaning");
    t.clean("Hello.");
    await settle();
    expect(t.inserted).toEqual(["Hello."]);
  });

  it("inserts the transcript as heard at once when its button is clicked during cleanup", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "um hello");
    t.dictation.toggle(thread);
    expect(t.inserted).toEqual(["um hello"]);
    expect(t.view()).toEqual(quiet);
    await settle();
    expect(t.server).toContain("cleanup interrupted");
    expect(t.microphones).toHaveLength(1);

    t.clean("Hello.");
    await settle();
    expect(t.inserted).toEqual(["um hello"]);
  });

  it("inserts a transcript as heard when its button is clicked before the transcript arrives", async () => {
    const t = rig({ cleaner: sonnet });
    t.dictation.start(thread);
    t.microphone().open();
    t.say(listening);
    await settle();
    t.wait(1500);
    t.dictation.release();
    t.dictation.toggle(thread);
    expect(t.phase()).toBe("finishing");
    t.say({ kind: "final", text: "um hello" });
    await settle();
    expect(t.cleanups).toEqual([]);
    expect(t.inserted).toEqual(["um hello"]);
  });

  it("sends after the cleaned text is in when Enter comes during cleanup", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "make it red");
    expect(t.dictation.submit(thread, t.submit)).toBe(true);
    await settle();
    expect(t.composer).toEqual(["pinned 1"]);

    t.clean("Make it red.");
    await settle();
    expect(t.composer).toEqual(["pinned 1", "inserted Make it red. at pin 1", "sent"]);
  });

  it("inserts no text and still finishes a pending send when cleanup drops filler words", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "uh you know um like");
    expect(t.dictation.submit(thread, t.submit)).toBe(true);
    t.clean("");
    await settle();
    expect(t.inserted).toEqual([""]);
    expect(t.composer).toEqual(["pinned 1", "inserted  at pin 1", "sent"]);
    expect(t.view()).toEqual(quiet);
  });

  it("waits for the cleaned text when Enter came while the dictation finished", async () => {
    const t = rig({ cleaner: sonnet });
    t.dictation.start(thread);
    t.microphone().open();
    t.say(listening);
    await settle();
    t.wait(1500);
    t.dictation.release();
    t.dictation.submit(thread, t.submit);
    t.say({ kind: "final", text: "make it red" });
    await settle();
    expect(t.phase()).toBe("cleaning");
    expect(t.composer).toEqual(["pinned 1"]);

    t.clean("Make it red.");
    await settle();
    expect(t.composer).toEqual(["pinned 1", "inserted Make it red. at pin 1", "sent"]);
  });

  it("sends the transcript as heard when cleanup fails after Enter", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "make it red");
    t.dictation.submit(thread, t.submit);
    t.timeOut();
    await settle();
    expect(t.composer).toEqual(["pinned 1", "inserted make it red at pin 1", "sent"]);
  });

  it("does not send on Esc during cleanup, but keeps the words", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "make it red");
    t.dictation.submit(thread, t.submit);
    t.dictation.escape(thread);
    await settle();
    expect(t.composer).toEqual(["pinned 1", "inserted make it red at pin 1"]);
  });

  it("keeps the cleaned text in the draft when the composer closes during cleanup", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "switch tabs");
    t.detach();
    t.clean("Switch tabs.");
    await settle();
    expect(t.inserted).toEqual([]);
    expect(t.kept).toEqual(["Switch tabs."]);
  });

  it("keeps the words in the draft when the composer closes and Esc skips cleanup", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "switch tabs");
    t.detach();
    t.dictation.escape(thread);
    expect(t.kept).toEqual(["switch tabs"]);
  });
});

describe("Dictation while an earlier text cleans", () => {
  it("records a press at once in the composer that cleans, and inserts both texts at their own pins", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "first");
    t.dictation.start(thread);
    expect(t.microphones).toHaveLength(2);
    expect(t.view().jobs.map(({ phase }) => phase)).toEqual(["cleaning", "starting"]);
    expect(t.phase()).toBe("starting");

    t.microphone().open();
    await settle();
    t.say(listening);
    t.say({ kind: "preview", committed: "second", tentative: "" });
    await settle();
    t.wait(1500);
    t.dictation.release();
    await settle();
    t.say({ kind: "final", text: "second" });
    await settle();
    expect(t.view().jobs.map(({ phase }) => phase)).toEqual(["cleaning", "cleaning"]);
    t.clean("Second.", 1);
    await settle();
    t.clean("First.", 0);
    await settle();
    expect(t.composer).toEqual([
      "pinned 1",
      "pinned 2",
      "inserted Second. at pin 2",
      "inserted First. at pin 1",
    ]);
    expect(t.view()).toEqual(quiet);
  });

  it("starts a click in another composer at once while the first one cleans", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "first");
    t.dictation.toggle(other);
    expect(t.phase(other)).toBe("starting");
    expect(t.phase()).toBe("cleaning");
    t.microphone().open();
    t.say(listening);
    await settle();
    expect(t.phase(other)).toBe("recording");

    t.clean("First.");
    await settle();
    expect(t.inserted).toEqual(["First."]);
    expect(t.phase(other)).toBe("recording");
  });

  it("drops only the press's own recording when a key is typed during the hold", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "first");
    t.dictation.start(thread);
    t.microphone().open();
    await settle();
    t.dictation.drop();
    await settle();
    expect(t.microphones[1]?.stopped).toBe(true);
    expect(t.view().jobs.map(({ phase }) => phase)).toEqual(["cleaning"]);
    expect(t.server).not.toContain("cleanup interrupted");

    t.clean("First.");
    await settle();
    expect(t.inserted).toEqual(["First."]);
  });

  it("drops nothing when a key is typed after the press ended a recording that now finishes", async () => {
    const t = rig();
    t.dictation.toggle(thread);
    t.microphone().open();
    t.say(listening);
    await settle();
    t.wait(1500);
    t.dictation.start(thread);
    t.dictation.drop();
    t.say({ kind: "final", text: "Still here." });
    await settle();
    expect(t.inserted).toEqual(["Still here."]);
  });

  it("waits on Enter only for its own composer's texts", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "first");
    expect(t.dictation.submit(other, t.submit)).toBe(false);

    t.dictation.start(thread);
    t.microphone().open();
    await settle();
    t.say(listening);
    t.say({ kind: "preview", committed: "second", tentative: "" });
    await settle();
    t.wait(1500);
    expect(t.dictation.submit(thread, t.submit)).toBe(true);
    t.clean("First.", 0);
    await settle();
    expect(t.composer).toEqual(["pinned 1", "inserted First. at pin 1"]);
    t.say({ kind: "final", text: "second" });
    await settle();
    t.clean("Second.", 1);
    await settle();
    expect(t.composer).toEqual([
      "pinned 1",
      "inserted First. at pin 1",
      "pinned 2",
      "inserted Second. at pin 2",
      "sent",
    ]);
  });

  it("sends on time and keeps recording when the composer records again after Enter", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "first");
    const resubmit = () =>
      t.composer.push(t.dictation.submit(thread, t.submit) ? "waits again" : "sent");
    expect(t.dictation.submit(thread, resubmit)).toBe(true);
    t.dictation.start(thread);
    t.microphone().open();
    await settle();
    t.wait(1500);

    t.clean("First.");
    await settle();
    expect(t.composer).toEqual(["pinned 1", "inserted First. at pin 1", "sent"]);
    expect(t.phase()).toBe("recording");
  });

  it("cancels the recording on Esc first, then inserts the waiting text as heard", async () => {
    const t = rig({ cleaner: sonnet });
    await heard(t, "first");
    t.dictation.start(thread);
    t.microphone().open();
    await settle();
    expect(t.dictation.escape(thread)).toBe(true);
    expect(t.view().jobs.map(({ phase }) => phase)).toEqual(["cleaning"]);
    expect(t.inserted).toEqual([]);
    expect(t.dictation.escape(thread)).toBe(true);
    expect(t.inserted).toEqual(["first"]);
    expect(t.view()).toEqual(quiet);
  });
});

describe("keepDictation", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists a draft again when its panel was dropped before its text arrived", () => {
    const entries = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => entries.get(key) ?? null,
        setItem: (key: string, value: string) => entries.set(key, value),
        removeItem: (key: string) => entries.delete(key),
      },
    });
    const registry = AtomRegistry.make();
    const project = ProjectId.make(crypto.randomUUID());
    const draft = `draft:${project}:${crypto.randomUUID()}` as const;
    registry.set(projectPanels(project), {
      layout: thread,
      active: thread,
      focused: false,
      hiddenDrafts: [],
    });
    keepDictation(registry, draft, "Make it red.");
    expect(registry.get(draftMessage(draft))).toBe("Make it red.");
    expect(registry.get(projectPanels(project))?.hiddenDrafts).toEqual([draft]);

    keepDictation(registry, draft, "And blue.");
    expect(registry.get(draftMessage(draft))).toBe("Make it red. And blue.");
    expect(registry.get(projectPanels(project))?.hiddenDrafts).toEqual([draft]);
  });
});

describe("spaceDictation", () => {
  it.each([
    ["into an empty composer", "Hello.", "", "", "Hello."],
    ["after a word", "big", "o", "", " big"],
    ["before a word", "big", "", "w", "big "],
    ["between two words", "big", "o", "w", " big "],
    ["after a space or a new line", "big", "\n", " ", "big"],
    ["after an opening bracket", "big", "(", ")", "big"],
    ["before punctuation", "big", "o", ".", " big"],
    ["when the text starts with punctuation", ", then", "o", "", ", then"],
    ["after trimming the engine's spaces", "  Hello  ", "", "", "Hello"],
    ["for silence", "   ", "o", "w", ""],
  ])("spaces text %s", (_case, text, before, after, expected) => {
    expect(spaceDictation(text, before, after)).toBe(expected);
  });
});
