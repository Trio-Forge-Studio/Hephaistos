import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { SpeechDevice, SpeechModel, SpeechModelState, TextModel } from "@hephaistos/contracts";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Match from "effect/Match";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlert, CircleCheck, Download, Plus, X } from "lucide-react";
import { type ReactElement, useState } from "react";
import {
  availableCleanupModel,
  availableOwnCleanupModel,
  availableTextModel,
  recommendedCleanupModel,
  visibleModels,
  type ProviderSettings,
} from "./modelPreferences.ts";
import { ModelSetting } from "./ModelSetting.tsx";
import { Toggle } from "./ProviderControls.tsx";
import { setCleanupModel, usePreferences } from "./providerSettings.ts";
import { useProviderNames } from "./providers.ts";
import {
  addDictionaryWords,
  dictionaryWordsAtom,
  maxWordLength,
  maxWords,
  removeDictionaryWord,
} from "./speech/dictionary.ts";
import {
  setVoicePreferences,
  voicePreferencesAtom,
  type IndicatorLook,
  type IndicatorPosition,
} from "./speech/preferences.ts";
import {
  cancelSpeechModelDownloadAtom,
  deleteSpeechModelAtom,
  downloadSpeechModelAtom,
  speechStatusAtom,
} from "./speech/status.ts";

type Action = "download" | "cancel" | "delete";

const megabytes = (bytes: number) => Math.round(bytes / 1_000_000).toLocaleString("en-US");

interface ModelView {
  readonly icon?: ReactElement;
  readonly label: string;
  readonly detail?: string;
  readonly action: ReactElement;
  readonly progress?: ReactElement;
}

function modelView(
  download: SpeechModelState,
  size: string,
  pending: Action | undefined,
  run: (action: Action) => void,
  confirmDelete: () => void,
): ModelView {
  return Match.value(download).pipe(
    Match.discriminatorsExhaustive("state")({
      missing: () => ({
        label: "Not downloaded.",
        detail: ` It takes ${size} MB and runs on this computer.`,
        action: (
          <button
            className="secondary"
            disabled={pending === "download"}
            onClick={() => run("download")}
          >
            <Download size={14} />
            Download
          </button>
        ),
      }),
      downloading: ({ received: bytes, total }) => {
        const received = Math.min(bytes, total);
        return {
          label: "Downloading.",
          detail: ` ${megabytes(received)} of ${megabytes(total)} MB.`,
          action: (
            <button
              className="secondary"
              disabled={pending === "cancel"}
              onClick={() => run("cancel")}
            >
              Cancel
            </button>
          ),
          progress: (
            <div
              role="progressbar"
              aria-label="Model download"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={received}
              className="h-1.5 w-full overflow-hidden rounded-full bg-line"
            >
              <div
                className="h-full rounded-full bg-ember motion-safe:transition-[width]"
                style={{ width: (total ? (received / total) * 100 : 0) + "%" }}
              />
            </div>
          ),
        };
      },
      ready: () => ({
        icon: <CircleCheck size={14} className="shrink-0 text-success" />,
        label: "Ready.",
        detail: ` It uses ${size} MB on this computer.`,
        action: (
          <button className="secondary" disabled={pending === "delete"} onClick={confirmDelete}>
            Delete
          </button>
        ),
      }),
      failed: ({ message }) => ({
        icon: <CircleAlert size={14} className="shrink-0 text-warning" />,
        label: "The download failed. " + message,
        action: (
          <button
            className="secondary"
            disabled={pending === "download"}
            onClick={() => run("download")}
          >
            Retry
          </button>
        ),
      }),
    }),
  );
}

function ModelRow({ model, download }: { model: SpeechModel; download: SpeechModelState }) {
  const tasks = {
    download: useAtomSet(downloadSpeechModelAtom, { mode: "promiseExit" }),
    cancel: useAtomSet(cancelSpeechModelDownloadAtom, { mode: "promiseExit" }),
    delete: useAtomSet(deleteSpeechModelAtom, { mode: "promiseExit" }),
  };
  const [pending, setPending] = useState<Action>();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const run = async (action: Action) => {
    setConfirming(false);
    setPending(action);
    setError("");
    const exit = await tasks[action]();
    setPending((current) => (current === action ? undefined : current));
    if (Exit.isFailure(exit)) {
      const cause = Cause.squash(exit.cause);
      setError(cause instanceof Error ? cause.message : "Could not change the model. Try again.");
    }
  };
  const view = modelView(
    download,
    megabytes(model.bytes),
    pending,
    (action) => void run(action),
    () => setConfirming(true),
  );
  return (
    <div className="pref-line flex-wrap gap-y-2">
      <div className="min-w-0 flex-1">
        <strong>{model.name}</strong>
        <p className={view.icon && "flex items-center gap-1.5"}>
          {view.icon}
          <span>
            <span role="status">{view.label}</span>
            {view.detail}
          </span>
        </p>
      </div>
      {view.action}
      {view.progress}
      {confirming && download.state === "ready" && (
        <div className="flex w-full flex-wrap items-center gap-2 rounded-lg border border-line p-3">
          <span className="mr-auto">
            Delete the model? Dictation stops working until you download it again.
          </span>
          <button className="toolbar" onClick={() => setConfirming(false)}>
            Cancel
          </button>
          <button className="secondary text-danger" onClick={() => void run("delete")}>
            Delete model
          </button>
        </div>
      )}
      {error && download.state !== "failed" && (
        <p role="alert" className="w-full text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

function deviceText(device: SpeechDevice | null) {
  if (!device) return "Hephaistos picks the GPU or the CPU the first time you dictate.";
  return device.kind === "gpu" ? "Runs on " + device.name + "." : "Runs on the CPU.";
}

function Dictionary() {
  const words = useAtomValue(dictionaryWordsAtom);
  const [draft, setDraft] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  return (
    <>
      <div className="appearance-heading mt-7">
        <h2>Your dictionary</h2>
        {words.length > 0 && (
          <span className="text-sm text-muted">
            {words.length} {words.length === 1 ? "word" : "words"}
          </span>
        )}
      </div>
      <div className="setting-group">
        <form
          className="pref-line flex-wrap gap-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            const { tooLong, overLimit } = addDictionaryWords(draft);
            setDraft([...tooLong, ...overLimit].join(", "));
            setProblems([
              ...(tooLong.length ? [`Words can be up to ${maxWordLength} characters.`] : []),
              ...(overLimit.length ? [`Your dictionary is full at ${maxWords} words.`] : []),
            ]);
          }}
        >
          <input
            aria-label="Words to add"
            className="h-7 min-w-0 flex-1 px-2 text-[13px]"
            placeholder="Words separated by commas"
            spellCheck={false}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              setProblems([]);
            }}
          />
          <button type="submit" className="secondary" disabled={!draft.trim()}>
            <Plus size={14} />
            Add
          </button>
          {problems.length > 0 && (
            <p role="alert" className="w-full text-danger">
              {problems.join(" ")}
            </p>
          )}
        </form>
        {words.length > 0 && (
          <ul aria-label="Dictionary words" className="flex flex-wrap gap-1.5 px-4 py-3">
            {words.map((word) => (
              <li
                key={word}
                className="flex max-w-full items-center gap-0.5 rounded-md border border-line bg-panel py-0.5 pr-0.5 pl-2 text-[13px] text-panel-ink"
              >
                <span className="truncate">{word}</span>
                <button
                  className="icon size-5"
                  aria-label={"Remove " + word}
                  title={"Remove " + word}
                  onClick={() => removeDictionaryWord(word)}
                >
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="mt-2 text-muted">
        Dictation writes these words the way you spell them here. Roblox terms are built in.
      </p>
    </>
  );
}

function modelName(
  prefs: ProviderSettings,
  names: Record<string, string>,
  choice: TextModel | undefined,
) {
  if (!choice) return undefined;
  const model = visibleModels(prefs[choice.provider]).find(({ id }) => id === choice.model);
  return names[choice.provider] + " · " + (model?.name ?? choice.model);
}

/** The model a newly separate cleanup model starts with: the best measured one, else the text model. */
export function separateCleanupModel(on: boolean, prefs: ProviderSettings) {
  return on ? (recommendedCleanupModel(prefs) ?? availableTextModel(prefs)) : undefined;
}

const sameModel = (left: TextModel | undefined, right: TextModel) =>
  left?.provider === right.provider && left.model === right.model && left.effort === right.effort;

function Cleanup({ openProviders }: { openProviders: () => void }) {
  const { cleanup } = useAtomValue(voicePreferencesAtom);
  const prefs = usePreferences();
  const names = useProviderNames();
  const own = availableOwnCleanupModel(prefs);
  const [chosen, choose] = useState(own !== undefined);
  const separate = chosen || own !== undefined;
  const text = modelName(prefs, names, availableTextModel(prefs));
  const recommended = recommendedCleanupModel(prefs);
  const suggestion =
    recommended && !sameModel(availableCleanupModel(prefs), recommended)
      ? modelName(prefs, names, recommended) +
        (recommended.effort ? `, ${recommended.effort} effort` : "")
      : undefined;
  const useSeparate = (on: boolean) => {
    choose(on);
    setCleanupModel(separateCleanupModel(on, prefs));
  };
  return (
    <>
      <div className="appearance-heading mt-7">
        <h2>Cleanup</h2>
      </div>
      <div className="setting-group">
        <div className="pref-line">
          <div>
            <strong>Clean up transcripts</strong>
            <p>
              Fixes punctuation, filler words and corrections before the text is inserted. Sends the
              transcript, the composer text around the cursor and your dictionary to the cleanup
              model, never audio.
            </p>
          </div>
          <Toggle
            label="Clean up transcripts"
            checked={cleanup}
            set={(on) => setVoicePreferences({ cleanup: on })}
          />
        </div>
        <div className={"pref-line flex-wrap gap-y-2" + (cleanup ? "" : " opacity-60")}>
          <div className="min-w-0 flex-1 basis-52">
            <strong>Cleanup model</strong>
            {separate ? (
              <p>A model only for cleanup, such as a faster one. Turn off to use the text model.</p>
            ) : text ? (
              <p>Uses the text model, {text}. Turn on to choose a separate one.</p>
            ) : (
              <p>
                No text model is set.{" "}
                <button
                  type="button"
                  className="text-ink underline underline-offset-2"
                  disabled={!cleanup}
                  onClick={openProviders}
                >
                  Choose one in Providers
                </button>
                , or turn on to choose a separate one.
              </p>
            )}
            {suggestion && <p>Suggested: {suggestion}.</p>}
          </div>
          {separate && (
            <ModelSetting
              scope="cleanup"
              disabled={!cleanup}
              value={own}
              onChange={(model) => {
                setCleanupModel(model);
                if (!model) choose(false);
              }}
            />
          )}
          <Toggle
            label="Use a separate cleanup model"
            checked={separate}
            disabled={!cleanup}
            set={useSeparate}
          />
        </div>
      </div>
      <p className="mt-2 text-muted">
        If cleanup fails or runs out of time, the text is inserted as heard. Esc inserts it at once.
      </p>
    </>
  );
}

function Choice<T extends string>({
  label,
  items,
  current,
  choose,
}: {
  label: string;
  items: readonly (readonly [T, string])[];
  current: T;
  choose: (item: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="segment">
      {items.map(([item, name]) => (
        <button
          key={item}
          type="button"
          aria-pressed={item === current}
          onClick={() => choose(item)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

const looks = [
  ["dashes", "Dashes"],
  ["dots", "Dot scope"],
] as const satisfies readonly (readonly [IndicatorLook, string])[];

const positions = [
  ["island", "Island"],
  ["composer", "Composer"],
] as const satisfies readonly (readonly [IndicatorPosition, string])[];

function Indicator() {
  const { look, position } = useAtomValue(voicePreferencesAtom);
  return (
    <>
      <div className="appearance-heading mt-7">
        <h2>Indicator</h2>
      </div>
      <div className="setting-group">
        <div className="pref-line">
          <div>
            <strong>Style</strong>
            <p>How the recording indicator draws your voice.</p>
          </div>
          <Choice
            label="Indicator style"
            items={looks}
            current={look}
            choose={(next) => setVoicePreferences({ look: next })}
          />
        </div>
        <div className="pref-line">
          <div>
            <strong>Position</strong>
            <p>Where the indicator shows while you dictate.</p>
          </div>
          <Choice
            label="Indicator position"
            items={positions}
            current={position}
            choose={(next) => setVoicePreferences({ position: next })}
          />
        </div>
      </div>
    </>
  );
}

export function VoiceSettings({ openProviders }: { openProviders: () => void }) {
  const result = useAtomValue(speechStatusAtom);
  return (
    <div className="pref-content">
      <div className="appearance-heading">
        <h2>Dictation</h2>
      </div>
      {AsyncResult.isSuccess(result) ? (
        <div className="setting-group">
          <ModelRow model={result.value.model} download={result.value.download} />
          <div className="pref-line">
            <div>
              <strong>Device</strong>
              <p>{deviceText(result.value.device)}</p>
            </div>
          </div>
          <div className="pref-line">
            <div>
              <strong>Shortcut</strong>
              <p>Hold Right Alt to talk. Release to insert. Esc cancels.</p>
            </div>
            <kbd className="bg-panel py-0.5">Right Alt</kbd>
          </div>
        </div>
      ) : (
        <p role="status" className="text-muted">
          {AsyncResult.isFailure(result)
            ? "Could not read the dictation status."
            : "Checking dictation…"}
        </p>
      )}
      <Dictionary />
      <Cleanup openProviders={openProviders} />
      <Indicator />
    </div>
  );
}
