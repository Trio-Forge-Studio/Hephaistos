import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  Fact,
  FactInput,
  PermissionMode,
  ProjectId,
  Thread,
  TurnOptions,
} from "@hephaistos/contracts";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { BookOpen, ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { memoryAtom, saveFactAtom, deleteFactAtom } from "./atoms.ts";
import { Modal } from "./Dialogs.tsx";
import { Select } from "./ui/select.tsx";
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
  const [open, setOpen] = useState(false);
  return (
    <div className="border-t border-sidebar-line pt-1.5">
      <button
        className="row py-1.5 text-sidebar-muted hover:bg-selection hover:text-selection-ink"
        onClick={() => setOpen(true)}
      >
        <BookOpen size={15} />
        Project memory
      </button>
      {open && (
        <Modal
          wide
          open
          dismiss={() => setOpen(false)}
          title="Project memory"
          icon={<BookOpen size={16} />}
        >
          <div className="max-h-[calc(100vh-160px)] overflow-y-auto p-5">
            <Memory projectId={projectId} threads={threads} />
          </div>
        </Modal>
      )}
    </div>
  );
}
