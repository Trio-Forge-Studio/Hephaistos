import {
  DictationId,
  SpeechError,
  type CleanupDictationInput,
  type DictationUpdate,
  type SpeechModelState,
  type TextModel,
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
import { availableCleanupModel } from "../modelPreferences.ts";
import { providerSettings } from "../providerSettings.ts";
import { MicrophoneError, prepareCapture, startCapture, type Capture } from "./capture.ts";
import { dictionaryWordsAtom } from "./dictionary.ts";
import { voicePreferences } from "./preferences.ts";
import { speechStatusAtom } from "./status.ts";

export const TAP_MS = 250;
export const TAIL_MS = 200;
/** A provider that starts cold and answers a few sentences fits well inside this. */
export const CLEANUP_TIMEOUT_MS = 30_000;
export const CONTEXT_BEFORE = 4_000;
export const CONTEXT_AFTER = 1_000;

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
  readonly phase: "starting" | "recording" | "finishing" | "cleaning";
  readonly target: DraftKey;
  readonly preview: Preview;
}

export type DictationView =
  | { readonly phase: "idle"; readonly failure: Failure | null }
  | Dictating;

export type SpeechFailure = SpeechError | RpcClientError.RpcClientError;

/** The text around the insertion point that cleanup reads. */
export interface ComposerContext {
  readonly before: string;
  readonly after: string;
}

export interface Composer {
  /** Inserts the text at the cursor, or returns false when the composer is read-only. */
  readonly insert: (text: string) => boolean;
  readonly context: () => ComposerContext;
}

/** Off, on without a model it can use, or the model that cleans transcripts. */
export type Cleaner = "off" | "no-model" | TextModel;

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
  readonly words: () => readonly string[];
  readonly cleaner: () => Cleaner;
  readonly clean: (input: CleanupDictationInput) => Effect.Effect<string, SpeechFailure>;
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

/** What waits for the text: a press queued behind it and a send queued by Enter. */
interface Queued {
  readonly next: DraftKey | null;
  readonly send: (() => void) | null;
}

interface Cleaning extends Queued {
  readonly phase: "cleaning";
  readonly id: DictationId;
  readonly target: DraftKey;
  readonly preview: Preview;
  readonly heard: string;
  readonly stop: AbortController;
}

type Heard = Exclude<DictationUpdate, { kind: "listening" }>;
type Idle = { readonly phase: "idle"; readonly failure: Failure | null };
type Listening =
  | (Live & { readonly phase: "starting" })
  | (Live & { readonly phase: "recording"; readonly capture: Capture })
  | (Live & Queued & { readonly phase: "finishing"; readonly capture: Capture });
type Active = Listening | Cleaning;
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

const cleanupTimedOut: Problem = {
  reason: "cleanup",
  message: "Cleanup took too long, so the text was inserted as heard.",
};

const noCleanupModel: Problem = {
  reason: "cleanup",
  message:
    "Choose a cleanup model in Voice settings to clean up transcripts. The text was inserted as heard.",
};

function cleanupProblem(error: unknown): Problem {
  return error instanceof SpeechError && error.reason === "cleanup"
    ? describeFailure(error)
    : { reason: "cleanup", message: "Cleanup failed, so the text was inserted as heard." };
}

const nothingAround: ComposerContext = { before: "", after: "" };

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

type Waiting = Extract<Active, Queued>;

const waits = (state: State): state is Waiting =>
  state.phase === "finishing" || state.phase === "cleaning";

export class Dictation {
  #state: State = idle;
  #serving: Fiber.Fiber<void, SpeechFailure> | undefined;
  readonly #composers = new Map<DraftKey, Composer>();
  readonly #driver: DictationDriver;
  readonly #publish: (view: DictationView) => void;

  constructor(driver: DictationDriver, publish: (view: DictationView) => void) {
    this.#driver = driver;
    this.#publish = publish;
  }

  get active() {
    return this.#state.phase !== "idle";
  }

  attach(target: DraftKey, composer: Composer) {
    this.#composers.set(target, composer);
    return () => {
      if (this.#composers.get(target) === composer) this.#composers.delete(target);
    };
  }

  attached(key: string | undefined) {
    return [...this.#composers.keys()].find((target) => target === key);
  }

  start(target: DraftKey) {
    const state = this.#state;
    if (waits(state)) this.#set({ ...state, next: target });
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
    if (waits(state) && state.next) this.#set({ ...state, next: null });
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
      if (this.#listens(state.id)?.phase === "finishing") void state.capture.stop().then(end, end);
    });
  }

  submit(target: DraftKey, send: () => void) {
    const active = this.#state;
    if (active.phase !== "idle" && !waits(active) && active.target === target) this.release();
    const state = this.#state;
    if (!waits(state) || state.target !== target) return false;
    this.#set({ ...state, send });
    return true;
  }

  /** Stops listening and drops what waits for the text. During cleanup it inserts the text as heard. */
  cancel() {
    const state = this.#state;
    if (state.phase === "idle") return;
    this.#halt(state);
    this.#set(idle);
    if (state.phase === "cleaning") this.#insert(state.target, state.heard);
  }

  toggle(target: DraftKey) {
    const state = this.#state;
    if (state.phase === "idle" || state.target !== target) this.start(target);
    else if (!waits(state)) this.release();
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

  /** The dictation with this id while it still listens to the server, not once it cleans. */
  #listens(id: DictationId): Listening | undefined {
    const state = this.#state;
    return state.phase !== "idle" && state.phase !== "cleaning" && state.id === id
      ? state
      : undefined;
  }

  #update(id: DictationId, update: Heard) {
    const state = this.#listens(id);
    if (!state) return;
    if (update.kind === "preview") {
      const { committed, tentative } = update;
      this.#set({ ...state, preview: { committed, tentative } });
      return;
    }
    if (state.phase !== "starting") stopQuietly(state.capture);
    const queued: Queued =
      state.phase === "finishing"
        ? { next: state.next, send: state.send }
        : { next: null, send: null };
    const heard = update.text.trim();
    const cleaner = heard ? this.#driver.cleaner() : "off";
    if (cleaner === "off") this.#deliver(state.target, heard, queued, null);
    else if (cleaner === "no-model") this.#deliver(state.target, heard, queued, noCleanupModel);
    else this.#clean(state, heard, cleaner, queued);
  }

  #clean(state: Listening, heard: string, model: TextModel, queued: Queued) {
    const { id, target } = state;
    const { before, after } = this.#composers.get(target)?.context() ?? nothingAround;
    const stop = new AbortController();
    const preview = { committed: heard, tentative: "" };
    this.#set({ phase: "cleaning", id, target, preview, heard, stop, ...queued });
    const input = {
      transcript: heard,
      before: before.slice(-CONTEXT_BEFORE),
      after: after.slice(0, CONTEXT_AFTER),
      words: this.#driver.words(),
      model,
    };
    Effect.runFork(this.#driver.clean(input), { signal: stop.signal }).addObserver((exit) => {
      if (Exit.isSuccess(exit)) this.#cleaned(id, exit.value, null);
      else if (!Cause.hasInterruptsOnly(exit.cause))
        this.#cleaned(id, heard, cleanupProblem(Cause.squash(exit.cause)));
    });
    void this.#driver.delay(CLEANUP_TIMEOUT_MS).then(() => {
      this.#cleaned(id, heard, cleanupTimedOut);
    });
  }

  #cleaned(id: DictationId, text: string, problem: Problem | null) {
    const state = this.#state;
    if (state.phase !== "cleaning" || state.id !== id) return;
    state.stop.abort();
    this.#deliver(state.target, text, state, problem);
  }

  #deliver(target: DraftKey, text: string, { next, send }: Queued, problem: Problem | null) {
    this.#set(problem ? { phase: "idle", failure: { target, ...problem } } : idle);
    this.#insert(target, text);
    send?.();
    if (next) this.#begin(next);
  }

  #insert(target: DraftKey, text: string) {
    if (!this.#composers.get(target)?.insert(text)) this.#driver.keep(target, text);
  }

  #captured(id: DictationId, capture: Capture) {
    const state = this.#listens(id);
    if (state?.phase === "starting") this.#set({ ...state, phase: "recording", capture });
    else stopQuietly(capture);
  }

  #ended(id: DictationId, exit: Exit.Exit<void, SpeechFailure>) {
    if (Exit.isSuccess(exit)) this.#fail(id, stoppedEarly);
    else if (!Cause.hasInterruptsOnly(exit.cause))
      this.#fail(id, describeFailure(Cause.squash(exit.cause)));
    else if (this.#listens(id)) this.cancel();
  }

  #fail(id: DictationId, problem: Problem) {
    const state = this.#listens(id);
    if (!state) return;
    this.#halt(state);
    this.#set({ phase: "idle", failure: { target: state.target, ...problem } });
  }

  #halt(state: Active) {
    if (state.phase === "cleaning") {
      state.stop.abort();
      return;
    }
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
    words: () => registry.get(dictionaryWordsAtom),
    cleaner: () =>
      voicePreferences().cleanup
        ? (availableCleanupModel(providerSettings()) ?? "no-model")
        : "off",
    clean: (input) => Effect.flatMap(client, (rpc) => rpc.cleanupDictation(input)),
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
