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
import { draftMessage, isDraft, revealDraft, type DraftKey } from "../drafts.ts";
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

export type DictationPhase = "starting" | "recording" | "finishing" | "cleaning";

/**
 * One dictation the hub still works on. At most one records at a time, because
 * there is one microphone. The others wait for their transcript or clean it in
 * the background, so a new dictation never waits for them.
 */
export interface Dictating {
  readonly id: DictationId;
  readonly phase: DictationPhase;
  readonly target: DraftKey;
  readonly preview: Preview;
}

export interface DictationView {
  readonly jobs: readonly Dictating[];
  readonly failure: Failure | null;
}

export const quiet: DictationView = { jobs: [], failure: null };

export type ComposerPhase = "idle" | DictationPhase;

const rank: Record<ComposerPhase, number> = {
  idle: 0,
  finishing: 1,
  cleaning: 2,
  starting: 3,
  recording: 3,
};

/** What a composer shows: its recording first, then a text that cleans, then one that finishes. */
export function composerPhase(view: DictationView, target: DraftKey): ComposerPhase {
  let phase: ComposerPhase = "idle";
  for (const job of view.jobs)
    if (job.target === target && rank[job.phase] > rank[phase]) phase = job.phase;
  return phase;
}

export type SpeechFailure = SpeechError | RpcClientError.RpcClientError;

/** The text around the insertion point that cleanup reads. */
export interface ComposerContext {
  readonly before: string;
  readonly after: string;
}

export interface Composer {
  /**
   * Remembers the selection as the place for this dictation's text, follows
   * it through later edits and returns the text around it. `order` ranks
   * texts that wait at the same place.
   */
  readonly pin: (id: DictationId, order: number) => ComposerContext;
  /** Inserts the text at its pin, or else at the cursor. Returns false when the composer is read-only. */
  readonly insert: (id: DictationId, order: number, text: string) => boolean;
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

interface Base {
  readonly id: DictationId;
  readonly order: number;
  readonly target: DraftKey;
  readonly preview: Preview;
}

interface Live extends Base {
  readonly since: number;
  readonly chunks: Queue.Queue<string, Cause.Done>;
  readonly server: AbortController;
  /** Insert the transcript as heard, without cleanup. */
  readonly raw: boolean;
}

type Listening =
  | (Live & { readonly phase: "starting" })
  | (Live & { readonly phase: "recording" | "finishing"; readonly capture: Capture });

interface Cleaning extends Base {
  readonly phase: "cleaning";
  readonly heard: string;
  readonly stop: AbortController;
}

type Job = Listening | Cleaning;
type Heard = Exclude<DictationUpdate, { kind: "listening" }>;

/** A send queued by Enter until the texts its composer waited for are in. */
interface Send {
  readonly awaiting: ReadonlySet<DictationId>;
  readonly send: () => void;
}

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

const records = (job: Job): job is Listening =>
  job.phase === "starting" || job.phase === "recording";

export class Dictation {
  #jobs: readonly Job[] = [];
  #failure: Failure | null = null;
  #order = 0;
  #serving: Fiber.Fiber<void, SpeechFailure> | undefined;
  /** Ends the microphone tail of a released dictation at once. */
  readonly #tails = new Map<DictationId, () => void>();
  readonly #sends = new Map<DraftKey, Send>();
  /** The composer whose queued send runs now, so its form submits without waiting again. */
  #sending: DraftKey | undefined;
  readonly #composers = new Map<DraftKey, Composer>();
  readonly #driver: DictationDriver;
  readonly #publish: (view: DictationView) => void;

  constructor(driver: DictationDriver, publish: (view: DictationView) => void) {
    this.#driver = driver;
    this.#publish = publish;
  }

  /** Whether this composer still waits for dictated text. */
  pending(target: DraftKey) {
    return this.#jobs.some((job) => job.target === target);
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

  /** Right Alt went down: it ends the recording that runs, or records here. */
  start(target: DraftKey) {
    if (this.#recording()) this.release();
    else this.#begin(target);
  }

  release() {
    const job = this.#recording();
    if (!job) return;
    if (job.phase === "starting") {
      this.#drop(job);
      return;
    }
    const { committed, tentative } = job.preview;
    if (this.#driver.now() - job.since < TAP_MS && !(committed + tentative).trim()) {
      this.#drop(job);
      return;
    }
    this.#replace({ ...job, phase: "finishing" });
    const end = () => Queue.endUnsafe(job.chunks);
    this.#tails.set(job.id, () => {
      this.#tails.delete(job.id);
      void job.capture.stop().then(end, end);
    });
    void this.#driver.delay(TAIL_MS).then(() => this.#tails.get(job.id)?.());
  }

  /** Enter: sends once the texts this composer waits for are in. False when it waits for none. */
  submit(target: DraftKey, send: () => void) {
    if (this.#sending === target) return false;
    if (this.#recording()?.target === target) this.release();
    const awaiting = new Set(this.#mine(target).map(({ id }) => id));
    if (!awaiting.size) return false;
    this.#sends.set(target, { awaiting, send });
    return true;
  }

  /**
   * Esc: cancels the recording. With none, it inserts the texts that clean in
   * this composer as heard, drops the ones still being transcribed and drops
   * its queued send. Returns whether it did anything.
   */
  escape(target: DraftKey | undefined) {
    const recording = this.#recording();
    if (recording) {
      this.#drop(recording);
      return true;
    }
    if (!target || !this.pending(target)) return false;
    this.#sends.delete(target);
    for (const job of this.#mine(target)) {
      if (job.phase === "cleaning") this.#cleaned(job.id, job.heard, null);
      else this.#drop(job);
    }
    return true;
  }

  /** A key typed during a Right Alt hold: drops the recording the press started, never a text on its way. */
  drop() {
    const recording = this.#recording();
    if (recording) this.#drop(recording);
  }

  /**
   * The mic button: stops this composer's recording, inserts the texts it
   * waits for without cleanup, or records here and ends a recording elsewhere.
   */
  toggle(target: DraftKey) {
    const recording = this.#recording();
    if (recording?.target === target) {
      this.release();
      return;
    }
    if (this.pending(target)) {
      for (const job of this.#mine(target)) {
        if (job.phase === "cleaning") this.#cleaned(job.id, job.heard, null);
        else this.#replace({ ...job, raw: true });
      }
      return;
    }
    if (recording) this.release();
    this.#begin(target);
  }

  dismiss() {
    if (!this.#failure) return;
    this.#failure = null;
    this.#show();
  }

  level() {
    const job = this.#recording();
    return job?.phase === "recording" ? job.capture.level() : 0;
  }

  warm() {
    Effect.runFork(Effect.ignore(this.#driver.warm));
    void this.#driver.prepare().then(constVoid, constVoid);
  }

  #recording() {
    return this.#jobs.find(records);
  }

  #mine(target: DraftKey) {
    return this.#jobs.filter((job) => job.target === target);
  }

  #begin(target: DraftKey) {
    if (!this.#composers.has(target)) return;
    const problem = modelProblems[this.#driver.model() ?? "unknown"];
    if (problem) {
      this.#failure = { target, ...problem };
      this.#show();
      return;
    }
    if (this.#failure?.target === target) this.#failure = null;
    // One microphone: the new press takes over from a tail that still records.
    for (const end of this.#tails.values()) end();
    const id = DictationId.make(crypto.randomUUID());
    const chunks = Effect.runSync(Queue.unbounded<string, Cause.Done>());
    const server = new AbortController();
    const since = this.#driver.now();
    const order = ++this.#order;
    const job = {
      phase: "starting",
      id,
      order,
      target,
      since,
      chunks,
      server,
      raw: false,
    } as const;
    this.#jobs = [...this.#jobs, { ...job, preview: silence }];
    this.#show();
    // The engine serves one dictation at a time. The audio waits in `chunks` until it is free.
    const previous = this.#serving?.pollUnsafe() ? undefined : this.#serving;
    const serve = this.#serve(id, chunks);
    this.#serving = Effect.runFork(
      previous ? Effect.andThen(Fiber.await(previous), serve) : serve,
      { signal: server.signal },
    );
    this.#serving.addObserver((exit) => this.#ended(id, exit));
    void this.#driver
      .capture((pcm) => Queue.offerUnsafe(chunks, pcm))
      .then(
        (capture) => this.#captured(id, capture),
        (error: unknown) => this.#fail(id, describeFailure(error)),
      );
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
  #listens(id: DictationId) {
    return this.#jobs.find((job): job is Listening => job.id === id && job.phase !== "cleaning");
  }

  #update(id: DictationId, update: Heard) {
    const job = this.#listens(id);
    if (!job) return;
    if (update.kind === "preview") {
      const { committed, tentative } = update;
      this.#replace({ ...job, preview: { committed, tentative } });
      return;
    }
    this.#tails.delete(id);
    if (job.phase !== "starting") stopQuietly(job.capture);
    const heard = update.text.trim();
    const cleaner = heard && !job.raw ? this.#driver.cleaner() : "off";
    if (cleaner === "off") this.#deliver(job, heard, null);
    else if (cleaner === "no-model") this.#deliver(job, heard, noCleanupModel);
    else this.#clean(job, heard, cleaner);
  }

  #clean(job: Listening, heard: string, model: TextModel) {
    const { id, order, target } = job;
    const { before, after } = this.#composers.get(target)?.pin(id, order) ?? nothingAround;
    const stop = new AbortController();
    const preview = { committed: heard, tentative: "" };
    this.#replace({ phase: "cleaning", id, order, target, preview, heard, stop });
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
    const job = this.#jobs.find((each) => each.id === id);
    if (job?.phase !== "cleaning") return;
    job.stop.abort();
    this.#deliver(job, text, problem);
  }

  #deliver(job: Job, text: string, problem: Problem | null) {
    const { id, order, target } = job;
    this.#jobs = this.#jobs.filter((each) => each.id !== id);
    if (problem) this.#failure = { target, ...problem };
    if (!this.#composers.get(target)?.insert(id, order, text)) this.#driver.keep(target, text);
    this.#show();
    const waiting = this.#sends.get(target);
    if (!waiting?.awaiting.has(id)) return;
    const awaiting = new Set(waiting.awaiting);
    awaiting.delete(id);
    if (awaiting.size) {
      this.#sends.set(target, { ...waiting, awaiting });
      return;
    }
    this.#sends.delete(target);
    this.#sending = target;
    try {
      waiting.send();
    } finally {
      this.#sending = undefined;
    }
  }

  #captured(id: DictationId, capture: Capture) {
    const job = this.#listens(id);
    if (job?.phase === "starting") this.#replace({ ...job, phase: "recording", capture });
    else stopQuietly(capture);
  }

  #ended(id: DictationId, exit: Exit.Exit<void, SpeechFailure>) {
    if (Exit.isSuccess(exit)) this.#fail(id, stoppedEarly);
    else if (!Cause.hasInterruptsOnly(exit.cause))
      this.#fail(id, describeFailure(Cause.squash(exit.cause)));
    else {
      const job = this.#listens(id);
      if (job) this.#drop(job);
    }
  }

  #fail(id: DictationId, problem: Problem) {
    const job = this.#listens(id);
    if (!job) return;
    this.#failure = { target: job.target, ...problem };
    this.#drop(job);
  }

  /** Stops a dictation that has no text yet, and the send that waited for it. */
  #drop(job: Listening) {
    job.server.abort();
    this.#tails.delete(job.id);
    if (job.phase !== "starting") stopQuietly(job.capture);
    this.#jobs = this.#jobs.filter((each) => each.id !== job.id);
    if (this.#sends.get(job.target)?.awaiting.has(job.id)) this.#sends.delete(job.target);
    this.#show();
  }

  #replace(job: Job) {
    this.#jobs = this.#jobs.map((each) => (each.id === job.id ? job : each));
    this.#show();
  }

  #show() {
    this.#publish({
      jobs: this.#jobs.map(({ id, phase, target, preview }) => ({ id, phase, target, preview })),
      failure: this.#failure,
    });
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
    keep: (target, text) => keepDictation(registry, target, text),
  };
}

/**
 * Writes dictated text to the end of a draft whose composer is gone or
 * read-only, and lists the draft again if its panel was hidden meanwhile.
 */
export function keepDictation(registry: AtomRegistry.AtomRegistry, target: DraftKey, text: string) {
  const draft = registry.get(draftMessage(target)) ?? "";
  const next = draft + spaceDictation(text, draft.slice(-1), "");
  registry.set(draftMessage(target), next || undefined);
  if (isDraft(target) && next.trim()) revealDraft(registry, target);
}

export const dictationAtom = Atom.make<DictationView>(quiet).pipe(Atom.keepAlive);

export const voiceSettingsAtom = Atom.make(false).pipe(Atom.keepAlive);

export const dictationControlAtom = Atom.make((get) => {
  get.mount(clientAtom);
  get.mount(speechStatusAtom);
  const { registry } = get;
  return new Dictation(liveDriver(registry), (view) => registry.set(dictationAtom, view));
}).pipe(Atom.keepAlive);
