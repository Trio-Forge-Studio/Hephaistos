import {
  DictationId,
  SpeechError,
  type DictationUpdate,
  type SpeechModelState,
} from "@hephaistos/contracts";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { constVoid } from "effect/Function";
import * as Queue from "effect/Queue";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { RpcClientError } from "effect/rpc";
import * as Stream from "effect/Stream";
import { runtime, Session } from "../atoms.ts";
import { draftMessage, type DraftKey } from "../drafts.ts";
import { MicrophoneError, prepareCapture, startCapture, type Capture } from "./capture.ts";
import { dictionaryWordsAtom } from "./dictionary.ts";
import { speechStatusAtom } from "./status.ts";

export const TAP_MS = 250;
export const TAIL_MS = 200;

export interface Preview {
  readonly committed: string;
  readonly tentative: string;
}

export interface Problem {
  readonly reason: "microphone" | "model" | "busy" | "engine" | "cleanup";
  readonly message: string;
}

export interface Failure extends Problem {
  readonly target: DraftKey;
}

export interface Dictating {
  readonly phase: "starting" | "recording" | "finishing";
  readonly target: DraftKey;
  readonly preview: Preview;
}

export type DictationView =
  | { readonly phase: "idle"; readonly failure: Failure | null }
  | Dictating;

export type SpeechFailure = SpeechError | RpcClientError.RpcClientError;

export interface DictationDriver {
  readonly now: () => number;
  readonly delay: (ms: number) => Promise<void>;
  readonly dictate: (id: DictationId) => Stream.Stream<DictationUpdate, SpeechFailure>;
  readonly send: (id: DictationId, pcm: string) => Effect.Effect<void, SpeechFailure>;
  readonly finish: (id: DictationId) => Effect.Effect<void, SpeechFailure>;
  readonly warm: Effect.Effect<void, SpeechFailure>;
  readonly prepare: () => Promise<unknown>;
  readonly capture: (onChunk: (pcm: string) => void) => Promise<Capture>;
  readonly model: () => SpeechModelState["state"] | undefined;
  readonly keep: (target: DraftKey, text: string) => void;
}

interface Live {
  readonly id: DictationId;
  readonly target: DraftKey;
  readonly since: number;
  readonly chunks: Queue.Queue<string, Cause.Done>;
  readonly server: AbortController;
  readonly preview: Preview;
}

type Heard = Exclude<DictationUpdate, { kind: "listening" }>;
type Idle = { readonly phase: "idle"; readonly failure: Failure | null };
type Active =
  | (Live & { readonly phase: "starting" })
  | (Live & { readonly phase: "recording"; readonly capture: Capture })
  | (Live & {
      readonly phase: "finishing";
      readonly capture: Capture;
      readonly next: DraftKey | null;
      readonly send: (() => void) | null;
    });
type State = Idle | Active;

const idle: Idle = { phase: "idle", failure: null };
const silence: Preview = { committed: "", tentative: "" };

const speechProblems: Record<SpeechError["reason"], (detail: string) => Problem> = {
  "model-missing": () => ({
    reason: "model",
    message: "The voice model isn't downloaded. Download it in Settings to dictate.",
  }),
  download: () => ({
    reason: "model",
    message: "The voice model isn't ready yet. Finish its download in Settings.",
  }),
  busy: () => ({
    reason: "busy",
    message: "The speech engine is busy with another dictation. Try again in a moment.",
  }),
  engine: (detail) => ({ reason: "engine", message: "The speech engine failed: " + detail }),
  cleanup: (detail) => ({
    reason: "cleanup",
    message: "Cleanup failed, so the text was inserted as heard: " + detail,
  }),
  "unknown-dictation": () => ({
    reason: "engine",
    message: "The speech engine lost this dictation. Try again.",
  }),
};

const notConnected = new SpeechError({
  reason: "engine",
  detail: "Hephaistos is still connecting to its server.",
});

const stoppedEarly: Problem = {
  reason: "engine",
  message: "Dictation stopped before any text came back. Try again.",
};

export function describeFailure(error: unknown): Problem {
  if (error instanceof MicrophoneError) return { reason: "microphone", message: error.detail };
  if (error instanceof SpeechError) return speechProblems[error.reason](error.detail);
  return { reason: "engine", message: "The speech engine did not answer. Try again." };
}

const modelProblems: Record<SpeechModelState["state"] | "unknown", Problem | null> = {
  ready: null,
  missing: speechProblems["model-missing"](""),
  failed: speechProblems["model-missing"](""),
  downloading: speechProblems.download(""),
  unknown: describeFailure(notConnected),
};

const opening = /[\s([{]$/u;
const closing = /^[\s,.;:!?)\]}]/u;

export function needsSpace(left: string, right: string) {
  return left !== "" && right !== "" && !opening.test(left) && !closing.test(right);
}

export function spaceDictation(text: string, before: string, after: string) {
  const words = text.trim();
  if (!words) return "";
  return (needsSpace(before, words) ? " " : "") + words + (needsSpace(words, after) ? " " : "");
}

function stopQuietly(capture: Capture) {
  void capture.stop().then(constVoid, constVoid);
}

export class Dictation {
  #state: State = idle;
  #serving: Fiber.Fiber<void, SpeechFailure> | undefined;
  readonly #composers = new Map<DraftKey, (text: string) => boolean>();
  readonly #driver: DictationDriver;
  readonly #publish: (view: DictationView) => void;

  constructor(driver: DictationDriver, publish: (view: DictationView) => void) {
    this.#driver = driver;
    this.#publish = publish;
  }

  get active() {
    return this.#state.phase !== "idle";
  }

  attach(target: DraftKey, insert: (text: string) => boolean) {
    this.#composers.set(target, insert);
    return () => {
      if (this.#composers.get(target) === insert) this.#composers.delete(target);
    };
  }

  attached(key: string | undefined) {
    return [...this.#composers.keys()].find((target) => target === key);
  }

  start(target: DraftKey) {
    const state = this.#state;
    if (state.phase === "finishing") this.#set({ ...state, next: target });
    else if (state.phase === "idle") this.#begin(target);
    else this.release();
  }

  #begin(target: DraftKey) {
    if (!this.#composers.has(target)) return;
    const problem = modelProblems[this.#driver.model() ?? "unknown"];
    if (problem) {
      this.#set({ phase: "idle", failure: { target, ...problem } });
      return;
    }
    const id = DictationId.make(crypto.randomUUID());
    const chunks = Effect.runSync(Queue.unbounded<string, Cause.Done>());
    const server = new AbortController();
    const since = this.#driver.now();
    this.#set({ phase: "starting", id, target, since, chunks, server, preview: silence });
    const previous = this.#serving?.pollUnsafe() ? undefined : this.#serving;
    const serve = this.#serve(id, chunks);
    this.#serving = Effect.runFork(
      previous ? Effect.andThen(Fiber.await(previous), serve) : serve,
      {
        signal: server.signal,
      },
    );
    this.#serving.addObserver((exit) => this.#ended(id, exit));
    void this.#driver
      .capture((pcm) => Queue.offerUnsafe(chunks, pcm))
      .then(
        (capture) => this.#captured(id, capture),
        (error: unknown) => this.#fail(id, describeFailure(error)),
      );
  }

  release() {
    const state = this.#state;
    if (state.phase === "finishing" && state.next) this.#set({ ...state, next: null });
    if (state.phase === "starting") {
      this.cancel();
      return;
    }
    if (state.phase !== "recording") return;
    const { committed, tentative } = state.preview;
    if (this.#driver.now() - state.since < TAP_MS && !(committed + tentative).trim()) {
      this.cancel();
      return;
    }
    this.#set({ ...state, phase: "finishing", next: null, send: null });
    const end = () => Queue.endUnsafe(state.chunks);
    void this.#driver.delay(TAIL_MS).then(() => {
      if (this.#owns(state.id)?.phase === "finishing") void state.capture.stop().then(end, end);
    });
  }

  submit(target: DraftKey, send: () => void) {
    const active = this.#state;
    if (active.phase !== "idle" && active.phase !== "finishing" && active.target === target)
      this.release();
    const state = this.#state;
    if (state.phase !== "finishing" || state.target !== target) return false;
    this.#set({ ...state, send });
    return true;
  }

  cancel() {
    const state = this.#state;
    if (state.phase === "idle") return;
    this.#halt(state);
    this.#set(idle);
  }

  toggle(target: DraftKey) {
    const state = this.#state;
    if (state.phase === "idle" || state.target !== target) this.start(target);
    else if (state.phase !== "finishing") this.release();
  }

  dismiss() {
    if (this.#state.phase === "idle" && this.#state.failure) this.#set(idle);
  }

  level() {
    return this.#state.phase === "recording" ? this.#state.capture.level() : 0;
  }

  warm() {
    Effect.runFork(Effect.ignore(this.#driver.warm));
    void this.#driver.prepare().then(constVoid, constVoid);
  }

  #serve(id: DictationId, chunks: Queue.Dequeue<string, Cause.Done>) {
    const driver = this.#driver;
    const update = (next: Heard) => this.#update(id, next);
    return Effect.gen(function* () {
      const listening = yield* Deferred.make<void>();
      const receive = Stream.runForEach(driver.dictate(id), (next) =>
        next.kind === "listening"
          ? Deferred.succeed(listening, undefined)
          : Effect.sync(() => update(next)),
      );
      const forward = Deferred.await(listening).pipe(
        Effect.andThen(Stream.runForEach(Stream.fromQueue(chunks), (pcm) => driver.send(id, pcm))),
        Effect.andThen(driver.finish(id)),
        Effect.andThen(Effect.never),
      );
      return yield* Effect.raceFirst(receive, forward);
    });
  }

  #owns(id: DictationId): Active | undefined {
    const state = this.#state;
    return state.phase !== "idle" && state.id === id ? state : undefined;
  }

  #update(id: DictationId, update: Heard) {
    const state = this.#owns(id);
    if (!state) return;
    if (update.kind === "preview") {
      const { committed, tentative } = update;
      this.#set({ ...state, preview: { committed, tentative } });
      return;
    }
    if (state.phase !== "starting") stopQuietly(state.capture);
    this.#set(idle);
    if (!this.#composers.get(state.target)?.(update.text))
      this.#driver.keep(state.target, update.text);
    if (state.phase !== "finishing") return;
    state.send?.();
    if (state.next) this.#begin(state.next);
  }

  #captured(id: DictationId, capture: Capture) {
    const state = this.#owns(id);
    if (state?.phase === "starting") this.#set({ ...state, phase: "recording", capture });
    else stopQuietly(capture);
  }

  #ended(id: DictationId, exit: Exit.Exit<void, SpeechFailure>) {
    if (Exit.isSuccess(exit)) this.#fail(id, stoppedEarly);
    else if (!Cause.hasInterruptsOnly(exit.cause))
      this.#fail(id, describeFailure(Cause.squash(exit.cause)));
    else if (this.#owns(id)) this.cancel();
  }

  #fail(id: DictationId, problem: Problem) {
    const state = this.#owns(id);
    if (!state) return;
    this.#halt(state);
    this.#set({ phase: "idle", failure: { target: state.target, ...problem } });
  }

  #halt(state: Active) {
    state.server.abort();
    if (state.phase !== "starting") stopQuietly(state.capture);
  }

  #set(state: State) {
    this.#state = state;
    this.#publish(
      state.phase === "idle"
        ? state
        : { phase: state.phase, target: state.target, preview: state.preview },
    );
  }
}

const clientAtom = runtime.atom(Session.useSync(({ client }) => client));

function liveDriver(registry: AtomRegistry.AtomRegistry): DictationDriver {
  const client = Effect.suspend(() => {
    const result = registry.get(clientAtom);
    return AsyncResult.isSuccess(result) ? Effect.succeed(result.value) : Effect.fail(notConnected);
  });
  return {
    now: () => performance.now(),
    delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    dictate: (id) =>
      Stream.unwrap(
        Effect.map(client, (rpc) => rpc.dictate({ id, words: registry.get(dictionaryWordsAtom) })),
      ),
    send: (id, pcm) => Effect.flatMap(client, (rpc) => rpc.dictationAudio({ id, pcm })),
    finish: (id) => Effect.flatMap(client, (rpc) => rpc.finishDictation({ id })),
    warm: Effect.flatMap(client, (rpc) => rpc.warmDictation()),
    prepare: prepareCapture,
    capture: startCapture,
    model: () => {
      const status = registry.get(speechStatusAtom);
      return AsyncResult.isSuccess(status) ? status.value.download.state : undefined;
    },
    keep: (target, text) => {
      const draft = registry.get(draftMessage(target)) ?? "";
      registry.set(
        draftMessage(target),
        draft + spaceDictation(text, draft.slice(-1), "") || undefined,
      );
    },
  };
}

export const dictationAtom = Atom.make<DictationView>(idle).pipe(Atom.keepAlive);

export const voiceSettingsAtom = Atom.make(false).pipe(Atom.keepAlive);

export const dictationControlAtom = Atom.make((get) => {
  get.mount(clientAtom);
  get.mount(speechStatusAtom);
  const { registry } = get;
  return new Dictation(liveDriver(registry), (view) => registry.set(dictationAtom, view));
}).pipe(Atom.keepAlive);
