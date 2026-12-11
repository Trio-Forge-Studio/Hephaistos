import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRef, useState } from "react";

import type { Project } from "@hephaistos/contracts";
import type { AppInfo } from "../shared/bootstrap.ts";
import { appInfoAtom, createProjectAtom, projectsAtom } from "./atoms.ts";

export function App() {
  const projects = useAtomValue(projectsAtom);
  const refresh = useAtomRefresh(projectsAtom);
  const [selected, select] = useState<Project["id"]>();
  const system = useRef<HTMLDialogElement>(null);
  const create = useRef<HTMLDialogElement>(null);
  const games = AsyncResult.isSuccess(projects) ? projects.value : [];
  const current = games.find((game) => game.id === selected) ?? games[0];
  const open = () => create.current?.showModal();
  return (
    <div className="flex h-full text-sm">
      <aside className="flex w-62 shrink-0 flex-col border-r border-line bg-panel p-3">
        <div className="flex items-center gap-2.5 px-2 py-3 text-base font-semibold">
          <svg
            viewBox="0 0 32 32"
            width="26"
            fill="currentColor"
            className="text-ember"
            aria-hidden
          >
            <path d="M1 7h12V4h18v7l-6 2c-5 2-5 7-1 9l4 2v3H8v-3l4-2c3-2 3-5 1-7C8 14 4 12 1 7Z" />
          </svg>
          Hephaistos
        </div>
        <div className="mt-4 mb-2 flex items-center justify-between pl-2">
          <h2 className="text-xs font-medium text-muted">Projects</h2>
          <button className="icon" aria-label="New project" title="New project" onClick={open}>
            +
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {games.length ? (
            <ul>
              {games.map((game) => (
                <li key={game.id}>
                  <button
                    className="row"
                    aria-current={game === current}
                    title={game.folder}
                    onClick={() => select(game.id)}
                  >
                    <svg
                      width="16"
                      viewBox="0 0 20 20"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      aria-hidden
                    >
                      <path d="M2 5Q2 3 4 3H8L10 6H16Q18 6 18 8V15Q18 17 16 17H4Q2 17 2 15Z" />
                    </svg>
                    <span className="truncate">{game.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-2 text-muted">
              {AsyncResult.isFailure(projects)
                ? "Could not read projects."
                : AsyncResult.isSuccess(projects)
                  ? "No projects yet."
                  : "Loading…"}
            </p>
          )}
        </div>
        <button className="row" id="system" onClick={() => system.current?.showModal()}>
          <svg
            width="16"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden
          >
            <circle cx="10" cy="10" r="8" />
            <path d="M10 9v5M10 5v2" />
          </svg>
          System
        </button>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-15 shrink-0 items-center border-b border-line px-6 font-medium">
          <h1 className="truncate">{current?.name ?? "Projects"}</h1>
        </header>
        {current ? (
          <section className="p-6">
            <h2 className="mb-2 font-semibold">Project folder</h2>
            <p className="font-mono break-all text-muted">{current.folder}</p>
          </section>
        ) : (
          <section className="flex flex-1 flex-col items-center justify-center pb-16">
            <StarterBrick />
            <h2 className="mt-3 text-2xl font-semibold tracking-tight">Create your first game</h2>
            <p className="mt-2 mb-6 text-muted">
              Start a Roblox project with TypeScript, Rojo and Git.
            </p>
            <button className="primary" onClick={open}>
              New project
            </button>
          </section>
        )}
      </main>
      <dialog ref={create} aria-labelledby="create-title">
        <NewGame
          onDone={(game) => {
            create.current?.close();
            if (game) {
              select(game.id);
              refresh();
            }
          }}
        />
      </dialog>
      <dialog ref={system} aria-label="System" className="w-2xl">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="font-medium">System</h2>
          <button className="icon" aria-label="Close" onClick={() => system.current?.close()}>
            ×
          </button>
        </div>
        <SystemPanel />
      </dialog>
    </div>
  );
}

function StarterBrick() {
  return (
    <svg viewBox="0 0 300 164" width="300" aria-hidden>
      <defs>
        <pattern id="grid" width="48" height="24" patternUnits="userSpaceOnUse" x="6" y="2">
          <path d="M0 0 48 24M48 0 0 24" stroke="#31353a" strokeWidth=".8" />
        </pattern>
        <radialGradient id="fade">
          <stop offset=".35" stopColor="white" />
          <stop offset="1" />
        </radialGradient>
        <mask id="plate">
          <rect width="300" height="164" fill="url(#fade)" />
        </mask>
      </defs>
      <rect width="300" height="164" fill="url(#grid)" mask="url(#plate)" />
      <path d="M78 86 150 50 222 86 150 122Z" fill="#292e36" stroke="#515966" />
      <path d="M78 86v12l72 36 72-36V86l-72 36Z" fill="#1c2026" stroke="#515966" />
      <path d="M150 122v12M102 74l72 36M126 62l72 36M102 98l72-36M126 110l72-36" stroke="#515966" />
      <path d="M102 72v14M198 72v14M150 96v14" stroke="#e47535" strokeDasharray="3 3" />
      <path d="M102 44 150 20 198 44 150 68Z" fill="#ffb074" />
      <path d="M102 44v26l48 24V68Z" fill="#f2793d" />
      <path d="M150 68v26l48-24V44Z" fill="#c14d23" />
      {[
        [150, 32],
        [126, 44],
        [174, 44],
        [150, 56],
      ].map(([x, y]) => (
        <g key={String(x) + String(y)} transform={"translate(" + x + "," + y + ")"}>
          <path d="M-9-6v6a9 4.5 0 0 0 18 0v-6Z" fill="#df6226" />
          <ellipse cy="-6" rx="9" ry="4.5" fill="#ffce96" />
        </g>
      ))}
    </svg>
  );
}

function NewGame({ onDone }: { readonly onDone: (game?: Project) => void }) {
  const [name, setName] = useState("");
  const [parentFolder, setFolder] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const create = useAtomSet(createProjectAtom, { mode: "promiseExit" });
  return (
    <form
      className="w-[460px] p-6"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        const modal = event.currentTarget.closest("dialog");
        if (modal) modal.closedBy = "none";
        setBusy(true);
        setError("");
        const result = await create({ name, parentFolder });
        setBusy(false);
        if (modal) modal.closedBy = "closerequest";
        if (Exit.isFailure(result)) {
          const reason = Cause.squash(result.cause);
          setError(
            reason instanceof Error ? reason.message : "The server could not create the project.",
          );
          return;
        }
        setName("");
        onDone(result.value);
      }}
    >
      <h2 className="mb-5 text-lg font-semibold" id="create-title">
        New project
      </h2>
      <fieldset disabled={busy} className="space-y-4">
        <label className="block">
          Game name
          <input
            required
            name="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="My game"
          />
        </label>
        <div>
          <label htmlFor="folder">Parent folder</label>
          <div className="mt-2 flex gap-2">
            <input
              id="folder"
              name="parentFolder"
              required
              value={parentFolder}
              onChange={(e) => setFolder(e.target.value)}
              placeholder="Choose a folder"
            />
            <button
              type="button"
              className="secondary"
              onClick={async () => {
                const path = await window.hephaistos.chooseFolder();
                if (path) setFolder(path);
              }}
            >
              Browse
            </button>
          </div>
        </div>
        <p className="text-muted" role="status">
          {busy
            ? "Installing tools and preparing the game…"
            : "Hephaistos creates a new folder and commits the starter files to Git."}
        </p>
        {error && (
          <p role="alert" className="text-red-300">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setError("");
              onDone();
            }}
          >
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!name.trim() || !parentFolder.trim()}>
            {busy ? "Creating…" : "Create project"}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

function SystemPanel() {
  const appInfo = useAtomValue(appInfoAtom);
  return AsyncResult.isSuccess(appInfo) ? (
    <SystemRows info={appInfo.value} />
  ) : (
    <p className="p-4 text-muted">
      {AsyncResult.isFailure(appInfo) ? "The server did not answer." : "Loading…"}
    </p>
  );
}

function SystemRows({ info }: { readonly info: AppInfo }) {
  const rows: ReadonlyArray<readonly [label: string, value: string]> = [
    ["Hephaistos", info.appVersion],
    ["Electron", info.electronVersion],
    ["Chromium", info.chromeVersion],
    ["Node.js", info.nodeVersion],
    ["SQLite", info.sqliteVersion],
    ["Data folder", info.dataDirectory],
    ["Database", info.databasePath],
  ];
  return (
    <dl className="divide-y divide-line">
      {rows.map(([label, value]) => (
        <div key={label} className="flex gap-4 px-4 py-2.5 text-sm">
          <dt className="w-28 shrink-0 text-muted">{label}</dt>
          <dd className="min-w-0 font-mono text-[13px] break-all">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
