import { Combobox } from "@base-ui/react/combobox";
import { Dialog } from "@base-ui/react/dialog";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Project, ProjectId } from "@hephaistos/contracts";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Activity, Box, FolderOpen, LoaderCircle, Plus, Search, X } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import type { AppInfo } from "../shared/bootstrap.ts";
import { appInfoAtom, createProjectAtom } from "./atoms.ts";
import type { ProjectTabs } from "./projectTabs.ts";

interface ModalProps {
  readonly open: boolean;
  readonly dismiss: () => void;
}

export function Modal({
  open,
  dismiss,
  title,
  icon,
  children,
  busy,
  wide,
}: ModalProps & {
  readonly title: string;
  readonly icon: ReactNode;
  readonly children: ReactNode;
  readonly busy?: boolean;
  readonly wide?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) dismiss();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-black/55" />
        <Dialog.Popup
          ref={panel}
          initialFocus={() => panel.current?.querySelector("input") ?? true}
          className={`modal ${wide ? "w-xl" : "w-[480px]"}`}
        >
          <div className="flex items-center gap-2.5 border-b border-line px-5 py-3">
            <span className="text-muted">{icon}</span>
            <Dialog.Title className="font-semibold">{title}</Dialog.Title>
            <Dialog.Close className="icon ml-auto" aria-label="Close" disabled={busy}>
              <X size={16} />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ProjectSwitcher({
  open,
  dismiss,
  projects,
  tabs,
  select,
  create,
}: ModalProps & {
  readonly projects: readonly Project[];
  readonly tabs: ProjectTabs;
  readonly select: (id: ProjectId) => void;
  readonly create: () => void;
}) {
  return (
    <Modal open={open} dismiss={dismiss} title="Projects" icon={<FolderOpen size={17} />} wide>
      {projects.length ? (
        <Combobox.Root<Project>
          items={projects.toReversed()}
          inline
          open
          autoHighlight
          itemToStringLabel={(item) => item.name}
          filter={(item, query) => {
            const term = query.trim().toLowerCase();
            return (
              item.name.toLowerCase().includes(term) || item.folder.toLowerCase().includes(term)
            );
          }}
          onValueChange={(item) => {
            if (item) select(item.id);
          }}
        >
          <div className="relative mx-4 mt-4">
            <Search size={16} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <Combobox.Input
              className="w-full pl-9"
              placeholder="Search by name or folder"
              aria-label="Search projects"
            />
          </div>
          <Combobox.Empty className="p-6 text-center text-muted empty:hidden">
            No matching projects.
          </Combobox.Empty>
          <Combobox.List className="mx-2 my-3 max-h-[45vh] overflow-y-auto">
            {(project: Project) => (
              <Combobox.Item
                key={project.id}
                value={project}
                title={project.folder}
                className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 data-highlighted:bg-raised"
              >
                <Box
                  size={17}
                  className={project.id === tabs.active ? "text-ember" : "text-muted"}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{project.name}</div>
                  <div className="mt-0.5 truncate font-mono text-xs text-muted">
                    {project.folder}
                  </div>
                </div>
                {project.id === tabs.active ? (
                  <span className="text-xs text-ember">Active</span>
                ) : (
                  tabs.open.includes(project.id) && <span className="text-xs text-muted">Open</span>
                )}
              </Combobox.Item>
            )}
          </Combobox.List>
        </Combobox.Root>
      ) : (
        <p className="p-8 text-center text-muted">No projects yet.</p>
      )}
      <div className="border-t border-line p-2">
        <button className="row text-ink" onClick={create}>
          <Plus size={16} />
          New project
        </button>
      </div>
    </Modal>
  );
}

export function NewProject({
  open,
  dismiss,
  created,
}: ModalProps & { readonly created: (game: Project) => void }) {
  const [name, setName] = useState("");
  const [parentFolder, setFolder] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const create = useAtomSet(createProjectAtom, { mode: "promiseExit" });
  return (
    <Modal
      open={open}
      dismiss={() => {
        setError("");
        dismiss();
      }}
      title="New project"
      icon={<Box size={17} />}
      busy={busy}
    >
      <form
        className="p-5"
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy) return;
          setBusy(true);
          setError("");
          const result = await create({ name, parentFolder });
          setBusy(false);
          if (Exit.isFailure(result)) {
            const reason = Cause.squash(result.cause);
            setError(
              reason instanceof Error ? reason.message : "The server could not create the project.",
            );
            return;
          }
          setName("");
          created(result.value);
        }}
      >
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
                <FolderOpen size={15} />
                Browse
              </button>
            </div>
          </div>
          <p className="text-[13px] text-muted" role="status">
            {busy
              ? "Installing tools and preparing the game…"
              : "Hephaistos creates a new folder and commits the starter files to Git."}
          </p>
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Dialog.Close className="secondary">Cancel</Dialog.Close>
            <button
              type="submit"
              className="primary"
              disabled={!name.trim() || !parentFolder.trim()}
            >
              {busy && <LoaderCircle size={16} className="motion-safe:animate-spin" />}
              {busy ? "Creating…" : "Create project"}
            </button>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}

export function System(props: ModalProps) {
  return (
    <Modal {...props} title="System diagnostics" icon={<Activity size={17} />} wide>
      <SystemPanel />
    </Modal>
  );
}

function SystemPanel() {
  const appInfo = useAtomValue(appInfoAtom);
  return AsyncResult.isSuccess(appInfo) ? (
    <SystemRows info={appInfo.value} />
  ) : (
    <p className="p-5 text-muted">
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
    <dl className="divide-y divide-line px-5 py-2">
      {rows.map(([label, value]) => (
        <div key={label} className="flex gap-4 py-2.5">
          <dt className="w-24 shrink-0 text-muted">{label}</dt>
          <dd className="min-w-0 font-mono text-[13px] break-all">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ProjectDialogs({
  dialog,
  dismiss,
  projects,
  tabs,
  open,
  refresh,
  create,
}: {
  readonly dialog: "projects" | "new" | "system";
  readonly dismiss: () => void;
  readonly projects: readonly Project[];
  readonly tabs: ProjectTabs;
  readonly open: (id: ProjectId) => void;
  readonly refresh: () => void;
  readonly create: () => void;
}) {
  if (dialog === "projects")
    return (
      <ProjectSwitcher
        open
        dismiss={dismiss}
        projects={projects}
        tabs={tabs}
        select={open}
        create={create}
      />
    );
  if (dialog === "new")
    return (
      <NewProject
        open
        dismiss={dismiss}
        created={(project) => {
          open(project.id);
          refresh();
        }}
      />
    );
  return <System open dismiss={dismiss} />;
}
