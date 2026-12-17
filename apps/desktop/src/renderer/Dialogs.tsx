import { useMessages } from "./i18n/runtime.ts";
import { Backdrop } from "./ui/backdrop.tsx";
import { Combobox } from "@base-ui/react/combobox";
import { Dialog } from "@base-ui/react/dialog";
import type { NewProject, Project, ProjectId } from "@rofoundry/contracts";
import { Box, FolderOpen, Plus, Search, X } from "lucide-react";
import { type ReactNode, type RefObject, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { appInfoAtom } from "./atoms.ts";
import { ProjectMark } from "./ProjectMark.tsx";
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
  const t = useMessages().workspace;

  const panel = useRef<HTMLDivElement>(null);
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) dismiss();
      }}
    >
      <Dialog.Portal>
        <Backdrop />
        <Dialog.Popup
          ref={panel}
          initialFocus={() => panel.current?.querySelector("input") ?? true}
          className={`modal ${wide ? "w-xl" : "w-[480px]"}`}
        >
          <div className="flex items-center gap-2.5 border-b border-line px-5 py-3">
            <span className="text-muted">{icon}</span>
            <Dialog.Title className="font-semibold">{title}</Dialog.Title>
            <Dialog.Close className="icon ml-auto" aria-label={t.close} disabled={busy}>
              <X size={16} />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const projectRowHeight = 54;
const overscan = 3;

function ProjectList({
  children,
  list,
  first,
  setFirst,
  highlighted,
}: {
  readonly children: (project: Project, position?: Combobox.Item.Props) => ReactNode;
  readonly list: RefObject<HTMLDivElement | null> | null;
  readonly first: number;
  readonly setFirst: (index: number) => void;
  readonly highlighted: number;
}) {
  const projects = Combobox.useFilteredItems<Project>();
  const [visible, setVisible] = useState(0);
  useLayoutEffect(() => {
    const view = list?.current;
    if (!view) return undefined;
    const measure = () => setVisible(Math.ceil(view.clientHeight / projectRowHeight));
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(view);
    return () => resize.disconnect();
  }, [list]);

  const className = "mx-2 my-3 max-h-[45vh] overflow-y-auto";
  if (!list) {
    return (
      <Combobox.List className={className}>{(project: Project) => children(project)}</Combobox.List>
    );
  }

  const start = Math.max(0, first - overscan);
  const end = Math.min(projects.length, first + visible + overscan);
  const indices = Array.from({ length: end - start }, (_, offset) => start + offset);
  if (highlighted >= 0 && highlighted < start) indices.unshift(highlighted);
  if (highlighted >= end && highlighted < projects.length) indices.push(highlighted);

  return (
    <Combobox.List
      ref={list}
      className={className}
      onScroll={(event) => setFirst(Math.floor(event.currentTarget.scrollTop / projectRowHeight))}
    >
      <div className="relative" style={{ height: projects.length * projectRowHeight }}>
        {indices.map((index) => {
          const project = projects[index];
          if (!project) return null;
          return children(project, {
            index,
            "aria-posinset": index + 1,
            "aria-setsize": projects.length,
            style: {
              position: "absolute",
              insetInline: 0,
              top: index * projectRowHeight,
              height: projectRowHeight,
            },
          });
        })}
      </div>
    </Combobox.List>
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
  readonly create: (() => void) | undefined;
}) {
  const t = useMessages().workspace;

  const virtualized = projects.length > 20;
  const items = useMemo(() => projects.toReversed(), [projects]);
  const list = useRef<HTMLDivElement>(null);
  const [first, setFirst] = useState(0);
  const [highlighted, setHighlighted] = useState(-1);
  const reveal = (index: number) => {
    const view = list.current;
    if (!view) return;
    const top = index * projectRowHeight;
    const bottom = top + projectRowHeight;
    if (top < view.scrollTop) view.scrollTop = top;
    else if (bottom > view.scrollTop + view.clientHeight)
      view.scrollTop = bottom - view.clientHeight;
    setFirst(Math.floor(view.scrollTop / projectRowHeight));
  };
  return (
    <Modal open={open} dismiss={dismiss} title={t.projects} icon={<FolderOpen size={17} />} wide>
      {projects.length ? (
        <Combobox.Root<Project>
          items={items}
          inline
          open
          autoHighlight
          virtualized={virtualized}
          onItemHighlighted={
            virtualized
              ? (_, { index, reason }) => {
                  setHighlighted(index);
                  if (reason === "keyboard" && index >= 0) reveal(index);
                }
              : undefined
          }
          onInputValueChange={virtualized ? () => reveal(0) : undefined}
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
              placeholder={t.searchHint}
              aria-label={t.search}
            />
          </div>
          <Combobox.Empty className="p-6 text-center text-muted empty:hidden">
            {t.noMatch}
          </Combobox.Empty>
          <ProjectList
            list={virtualized ? list : null}
            first={first}
            setFirst={setFirst}
            highlighted={highlighted}
          >
            {(project, position) => (
              <Combobox.Item
                key={project.id}
                {...position}
                value={project}
                title={project.folder}
                className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 data-highlighted:bg-raised"
              >
                <ProjectMark project={project} active={project.id === tabs.active} />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{project.name}</div>
                  <div className="mt-0.5 truncate font-mono text-xs text-muted">
                    {project.folder}
                  </div>
                </div>
                {project.id === tabs.active ? (
                  <span className="text-xs text-ember">{t.active}</span>
                ) : (
                  tabs.open.includes(project.id) && (
                    <span className="text-xs text-muted">{t.opened}</span>
                  )
                )}
              </Combobox.Item>
            )}
          </ProjectList>
        </Combobox.Root>
      ) : (
        <p className="p-8 text-center text-muted">{t.noProjects}</p>
      )}
      <div className="border-t border-line p-2">
        <button className="row text-ink" disabled={!create} onClick={create}>
          <Plus size={16} />
          {t.newProject}
        </button>
      </div>
    </Modal>
  );
}

interface ProjectFormProps {
  readonly dismiss: () => void;
  readonly initial: NewProject | undefined;
  readonly submit: (input: NewProject) => void;
}

function ProjectForm({ dismiss, initial, submit }: ProjectFormProps) {
  const t = useMessages().workspace;

  const [name, setName] = useState(initial?.name ?? "");
  const info = useAtomValue(appInfoAtom);
  const linux = AsyncResult.isSuccess(info) ? info.value.linuxProjects : undefined;
  const [folder, setFolder] = useState(initial?.parentFolder);
  const parentFolder = folder ?? linux ?? "";
  const valid = Boolean(name.trim() && parentFolder.trim());
  return (
    <Modal open dismiss={dismiss} title={t.newProject} icon={<Box size={17} />}>
      <form
        className="p-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) submit({ name, parentFolder });
        }}
      >
        <fieldset className="space-y-4">
          <label className="block">
            {t.gameName}
            <input
              required
              name="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t.gameHint}
            />
          </label>
          <div>
            <label htmlFor="folder">{linux ? t.linuxFolder : t.folder}</label>
            <div className="mt-2 flex gap-2">
              <input
                id="folder"
                name="parentFolder"
                required
                value={parentFolder}
                onChange={(e) => setFolder(e.target.value)}
                placeholder={t.choose}
              />
              {AsyncResult.isSuccess(info) && !linux && (
                <button
                  type="button"
                  className="secondary"
                  onClick={async () => {
                    const path = await window.rofoundry.chooseFolder();
                    if (path) setFolder(path);
                  }}
                >
                  <FolderOpen size={15} />
                  {t.browse}
                </button>
              )}
            </div>
          </div>
          <p className="text-[13px] text-muted">{t.starter}</p>
          <div className="flex justify-end gap-2 pt-2">
            <Dialog.Close className="secondary">{t.cancel}</Dialog.Close>
            <button type="submit" className="primary" disabled={!valid}>
              {t.create}
            </button>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}

export function ProjectDialogs({
  dialog,
  dismiss,
  projects,
  tabs,
  open,
  initial,
  submit,
  create,
}: ProjectFormProps & {
  readonly dialog: "projects" | "new";
  readonly projects: readonly Project[];
  readonly tabs: ProjectTabs;
  readonly open: (id: ProjectId) => void;
  readonly create: (() => void) | undefined;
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
  return <ProjectForm dismiss={dismiss} initial={initial} submit={submit} />;
}
