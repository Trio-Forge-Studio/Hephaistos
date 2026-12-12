import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  AgentPreset,
  Fact,
  FactInput,
  PermissionMode,
  ProjectId,
  Provider,
  Thread,
  TurnOptions,
} from "@hephaistos/contracts";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { BookOpen, ChevronRight, Plus, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import {
  presetsAtom,
  savePresetAtom,
  deletePresetAtom,
  memoryAtom,
  saveFactAtom,
  deleteFactAtom,
} from "./atoms.ts";
import { Modal } from "./Dialogs.tsx";
import { Select } from "./ui/select.tsx";
import { ProviderMark } from "./ProviderControls.tsx";
import { ids, usePreferences, useProviderNames, useProviderAtom } from "./providers.ts";
import { allModels } from "./modelPreferences.ts";

export const modes = [
  { value: "ask", label: "Ask first" },
  { value: "review", label: "Review only" },
] satisfies { value: PermissionMode; label: string }[];
export const efforts = [
  { value: "auto", label: "Auto effort" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
] satisfies { value: "auto" | NonNullable<TurnOptions["effort"]>; label: string }[];
function describe(cause: Cause.Cause<unknown>) {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : "Could not reach the server.";
}
function useMutation(done: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (result: Promise<Exit.Exit<unknown, unknown>>) => {
    setError("");
    setBusy(true);
    const exit = await result;
    setBusy(false);
    if (Exit.isFailure(exit)) setError(describe(exit.cause));
    else done();
  };
  return { busy, error, submit };
}
function Actions({
  cancel,
  remove,
  busy,
  error,
  label,
}: {
  cancel: () => void;
  remove: (() => void) | undefined;
  busy: boolean;
  error: string;
  label: string;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
        {remove && (
          <button
            type="button"
            className="secondary mr-auto text-danger"
            onClick={() => (confirm ? remove() : setConfirm(true))}
            onBlur={() => setConfirm(false)}
          >
            {confirm ? "Confirm deletion" : "Delete"}
          </button>
        )}
        <button type="button" className="secondary" onClick={cancel}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={busy}>
          {label}
        </button>
      </div>
    </>
  );
}

type EditorProps = { projectId: ProjectId; done: () => void };
function PresetEditor({
  projectId,
  done,
  initial,
  skills,
  names,
}: {
  initial: AgentPreset | null;
  skills: readonly string[];
  names: readonly string[];
} & EditorProps) {
  const preferences = usePreferences();
  const providers = useProviderNames();
  const [provider, setProvider] = useState<Provider>(
    initial?.provider ?? ids.find((id) => preferences[id].enabled) ?? "claude",
  );
  const [name, setName] = useState(initial?.name ?? "");
  const [model, setModel] = useState(initial?.model ?? "");
  const [mode, setMode] = useState<PermissionMode>(initial?.mode ?? "ask");
  const [effort, setEffort] = useState<NonNullable<TurnOptions["effort"]> | "auto">(
    initial?.effort ?? "auto",
  );
  const [selected, setSelected] = useState(initial?.skills ?? []);
  const [prompt, setPrompt] = useState(initial?.prompt ?? "");
  const pref = preferences[provider];
  const profile = useAtomValue(useProviderAtom(provider, false));
  const models = allModels(
    AsyncResult.isSuccess(profile) && profile.value.models.length
      ? { ...pref, models: profile.value.models }
      : pref,
  ).filter((m) => !pref.hidden.includes(m.id));
  const save = useAtomSet(savePresetAtom, { mode: "promiseExit" });
  const remove = useAtomSet(deletePresetAtom, { mode: "promiseExit" });
  const { submit, error, busy } = useMutation(done);
  const issue =
    !initial && names.includes(name.trim())
      ? "A preset with that name already exists."
      : model && !models.some((m) => m.id === model)
        ? "Choose an available model."
        : "";
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (issue || busy) return;
        void submit(
          save({
            projectId,
            preset: {
              provider,
              name: name.trim(),
              mode,
              skills: selected,
              prompt,
              ...(model ? { model } : {}),
              ...(effort === "auto" ? {} : { effort }),
            },
          }),
        );
      }}
    >
      <fieldset disabled={busy} className="space-y-4">
        <label className="block">
          Preset name
          <input
            name="presetName"
            required
            maxLength={64}
            readOnly={!!initial}
            placeholder="Review gameplay"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            Provider
            <Select
              label="Preset provider"
              value={provider}
              items={ids.map((id) => ({ value: id, label: providers[id] }))}
              onValueChange={(id) => {
                setProvider(id);
                setModel("");
              }}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            Model
            <Select
              label="Preset model"
              value={model}
              items={[
                { value: "", label: "Provider default" },
                ...models.map((m) => ({ value: m.id, label: m.name })),
              ]}
              onValueChange={setModel}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            Reasoning
            <Select
              label="Preset effort"
              value={effort}
              items={efforts}
              onValueChange={setEffort}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            Permissions
            <Select label="Preset permissions" value={mode} items={modes} onValueChange={setMode} />
          </div>
        </div>
        <div className="text-xs text-muted">
          {mode === "ask"
            ? "Approve individual edits, shell requests and hub tools."
            : "Inspect code and read project memory. Changes and elevated commands are blocked."}
        </div>
        <label className="block">
          Starting prompt
          <textarea
            className="mt-2 block w-full resize-y"
            rows={3}
            maxLength={12000}
            name="starter"
            placeholder="Describe the first task. You can edit it before sending."
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
          />
        </label>
        <div>
          Project skills <span className="text-muted">· {selected.length} selected</span>
        </div>
        <div className="max-h-32 overflow-auto rounded-lg border border-line p-2">
          {!skills.length && !selected.length && (
            <p className="p-1 text-muted">This project has no installed skills.</p>
          )}
          {Array.from(new Set([...skills, ...selected])).map((skill) => (
            <label
              key={skill}
              className="flex items-center gap-2 rounded px-2 py-1 text-[13px] hover:bg-raised"
            >
              <input
                type="checkbox"
                className="!m-0 size-3.5 !w-3.5 flex-none accent-ember"
                checked={selected.includes(skill)}
                onChange={(event) =>
                  setSelected(
                    event.target.checked
                      ? [...selected, skill]
                      : selected.filter((s) => s !== skill),
                  )
                }
              />
              {skill}
              {!skills.includes(skill) && " (missing)"}
            </label>
          ))}
        </div>
        <Actions
          cancel={done}
          remove={
            initial ? () => void submit(remove({ projectId, name: initial.name })) : undefined
          }
          label="Save preset"
          error={issue || error}
          busy={busy}
        />
      </fieldset>
    </form>
  );
}

function Presets({ projectId }: { projectId: ProjectId }) {
  const data = useAtomValue(presetsAtom(projectId));
  const refresh = useAtomRefresh(presetsAtom(projectId));
  const [editor, edit] = useState<AgentPreset | null>();
  const providers = useProviderNames();
  if (AsyncResult.isFailure(data)) return <p role="alert">{describe(data.cause)}</p>;
  if (!AsyncResult.isSuccess(data)) return <p>Loading presets…</p>;
  const { presets, skills } = data.value;
  if (editor !== undefined)
    return (
      <PresetEditor
        projectId={projectId}
        initial={editor}
        names={presets.map((p) => p.name)}
        skills={skills}
        done={() => {
          refresh();
          edit(undefined);
        }}
      />
    );
  return (
    <>
      <p className="mb-4 text-muted">
        Reuse an agent setup for new threads in this project. Changes leave existing threads intact.
      </p>
      {presets.map((p) => (
        <button className="row gap-3 !py-3" key={p.name} onClick={() => edit(p)}>
          <ProviderMark id={p.provider} size={18} />
          <span className="min-w-0 flex-1 truncate text-left">
            {p.name}
            <span className="block truncate text-xs text-muted">
              {providers[p.provider]} · {p.model || "Default"} ·{" "}
              {p.mode === "ask" ? "Ask first" : "Review only"} · {p.skills.length} skills
            </span>
          </span>
          <ChevronRight size={14} />
        </button>
      ))}
      <button className="secondary mt-3" onClick={() => edit(null)}>
        <Plus size={14} />
        New preset
      </button>
    </>
  );
}

const kinds = [
  { value: "decision", label: "Decision" },
  { value: "convention", label: "Convention" },
  { value: "lesson", label: "Lesson" },
  { value: "reference", label: "Reference" },
] satisfies { value: FactInput["kind"]; label: string }[];
function FactEditor({ projectId, initial, done }: EditorProps & { initial: Fact | null }) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [body, setBody] = useState(initial?.body ?? "");
  const [kind, setKind] = useState<FactInput["kind"]>(initial?.kind ?? "decision");
  const save = useAtomSet(saveFactAtom, { mode: "promiseExit" });
  const remove = useAtomSet(deleteFactAtom, { mode: "promiseExit" });
  const { busy, submit, error } = useMutation(done);
  const previous = initial ? { id: initial.id, revision: initial.revision } : undefined;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy)
          void submit(
            save({ projectId, fact: { title, kind, body }, ...(previous ? { previous } : {}) }),
          );
      }}
    >
      <fieldset className="space-y-4" disabled={busy}>
        <label className="block">
          Title
          <input
            name="factTitle"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            required
            maxLength={120}
            placeholder="How scoring works"
          />
        </label>
        <Select label="Fact type" items={kinds} value={kind} onValueChange={setKind} />
        <label className="block">
          Note
          <textarea
            name="factBody"
            value={body}
            onChange={(event) => setBody(event.target.value)}
            required
            maxLength={16000}
            className="mt-2 block w-full resize-y font-mono text-[13px]"
            rows={8}
            placeholder="Write a fact or lesson in Markdown…"
          />
        </label>
        <Actions
          label="Save fact"
          cancel={done}
          remove={previous ? () => void submit(remove({ projectId, previous })) : undefined}
          error={error}
          busy={busy}
        />
      </fieldset>
    </form>
  );
}
function Memory({ projectId, threads }: { projectId: ProjectId; threads: readonly Thread[] }) {
  const data = useAtomValue(memoryAtom(projectId));
  const [editor, edit] = useState<Fact | null>();
  const [query, filter] = useState("");
  if (AsyncResult.isFailure(data)) return <p role="alert">{describe(data.cause)}</p>;
  if (!AsyncResult.isSuccess(data)) return <p>Loading memory…</p>;
  if (editor !== undefined)
    return (
      <FactEditor
        projectId={projectId}
        initial={editor}
        done={() => {
          edit(undefined);
          filter("");
        }}
      />
    );
  const facts = data.value.filter((f) =>
    [f.title, f.body, f.kind].some((s) => s.toLowerCase().includes(query.toLowerCase())),
  );
  return (
    <>
      <p className="mb-4 text-muted">
        Shared by this project’s threads. Stored outside the game repository. Agents receive the
        index and can request individual notes.
      </p>
      <div className="mb-3 flex items-center gap-2">
        <input
          aria-label="Search memory"
          value={query}
          onChange={(event) => filter(event.target.value)}
          placeholder="Search memory"
        />
        <button className="secondary" onClick={() => edit(null)}>
          <Plus size={14} />
          New fact
        </button>
      </div>
      {facts.map((f) => (
        <button key={f.id} className="row !items-start gap-2 !py-3" onClick={() => edit(f)}>
          <span className="min-w-0 flex-1 text-left">
            <span className="block truncate font-medium">{f.title}</span>
            <span className="mt-1 block truncate text-muted">{f.body}</span>
            <span className="mt-2 block truncate text-xs text-muted">
              <span className="capitalize text-ember">{f.kind}</span> ·{" "}
              {threads.find((t) => t.id === f.author)?.title ?? f.author} ·{" "}
              {new Date(f.updatedAt).toLocaleString()}
            </span>
          </span>
          <ChevronRight className="mt-1 text-muted" size={14} />
        </button>
      ))}
      {!facts.length && (
        <p className="py-7 text-center text-muted">
          {query ? "No matching facts." : "No facts saved yet."}
        </p>
      )}
    </>
  );
}
export function ProjectTools({
  projectId,
  threads,
}: {
  projectId: ProjectId;
  threads: readonly Thread[];
}) {
  const [panel, setPanel] = useState<"memory" | "presets">();
  return (
    <div className="border-t border-sidebar-line pt-2">
      <button
        className="row text-sidebar-muted hover:bg-selection hover:text-selection-ink"
        onClick={() => setPanel("memory")}
      >
        <BookOpen size={15} />
        Project memory
      </button>
      <button
        className="row text-sidebar-muted hover:bg-selection hover:text-selection-ink"
        onClick={() => setPanel("presets")}
      >
        <SlidersHorizontal size={15} />
        Agent presets
      </button>
      {panel && (
        <Modal
          wide
          open
          dismiss={() => setPanel(undefined)}
          title={panel === "memory" ? "Project memory" : "Agent presets"}
          icon={panel === "memory" ? <BookOpen size={16} /> : <SlidersHorizontal size={16} />}
        >
          <div className="max-h-[calc(100vh-160px)] overflow-y-auto p-5">
            {panel === "memory" ? (
              <Memory projectId={projectId} threads={threads} />
            ) : (
              <Presets projectId={projectId} />
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
