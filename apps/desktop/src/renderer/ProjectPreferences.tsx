import { Popover } from "@base-ui/react/popover";
import { useAtomRefresh, useAtomSet } from "@effect/atom-react";
import {
  ProjectIcon,
  projectSymbols,
  projectNameLimit,
  type Project,
  type ProjectId,
} from "@hephaistos/contracts";

import * as Schema from "effect/Schema";
import * as Exit from "effect/Exit";
import * as Cause from "effect/Cause";
import { useState, useRef } from "react";
import { projectsAtom, projectUpdates } from "./atoms.ts";
import { visibleModels } from "./modelPreferences.ts";
import { usePreferences } from "./providers.ts";
import { ProjectMark, symbols } from "./ProjectMark.tsx";
import { Select } from "./ui/select.tsx";

async function logo(file: File): Promise<ProjectIcon> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024)
    throw new Error("Choose a PNG, JPEG or WebP up to 5 MB.");
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not resize the logo.");
    const scale = canvas.width / Math.max(image.width, image.height);
    const w = image.width * scale,
      h = image.height * scale;
    ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    return Schema.decodeSync(ProjectIcon)({
      kind: "logo",
      src: canvas.toDataURL("image/png"),
    });
  } finally {
    image.close();
  }
}

export function ProjectPreferences({
  projects,
  active,
}: {
  projects: readonly Project[];
  active: ProjectId | undefined;
}) {
  const [selected, select] = useState(active);
  const project = projects.find((p) => p.id === selected) ?? projects.at(-1);
  if (!project)
    return (
      <p className="pref-content text-muted">
        Create a project to customize its name, icon and default model.
      </p>
    );
  return (
    <div className="pref-content">
      <div className="mb-6 flex items-center gap-2 px-4 text-muted">
        Settings for
        <Select
          label="Project"
          value={project.id}
          onValueChange={select}
          items={projects.toReversed().map((p) => ({
            value: p.id,
            label: (
              <span title={p.folder} className="flex items-center gap-2 text-ink">
                <ProjectMark project={p} />
                <span className="truncate">{p.name}</span>
              </span>
            ),
          }))}
        />
      </div>
      <ProjectForm key={project.id} project={project} />
    </div>
  );
}

function ProjectForm({ project }: { project: Project }) {
  const { claude } = usePreferences();
  const models = visibleModels(claude);
  const fields = projectUpdates(project.id);
  const rename = useAtomSet(fields.name, { mode: "promiseExit" });
  const setIcon = useAtomSet(fields.icon, { mode: "promiseExit" });
  const setModel = useAtomSet(fields.defaultModel, { mode: "promiseExit" });
  const refresh = useAtomRefresh(projectsAtom);
  const [name, setName] = useState(project.name);
  const [error, setError] = useState("");
  const model = project.defaultModel;
  const unavailable = model && !models.some((m) => m.id === model);

  const save = async (update: Promise<Exit.Exit<void, unknown>>) => {
    setError("");
    const result = await update;
    if (Exit.isFailure(result)) {
      const reason = Cause.squash(result.cause);
      setError(reason instanceof Error ? reason.message : "Could not save project settings.");
      return false;
    }
    refresh();
    return true;
  };

  return (
    <>
      <section className="divide-y divide-line rounded-xl border border-line bg-panel/40">
        <div className="pref-line">
          <div>
            <label htmlFor="project-name" className="font-semibold">
              Name
            </label>
            <p title={project.folder}>Renaming this project keeps its folder in place.</p>
          </div>
          <input
            className="h-8 max-w-64 px-2 text-[13px]"
            id="project-name"
            value={name}
            maxLength={projectNameLimit}
            onChange={(event) => setName(event.target.value)}
            onBlur={async (event) => {
              const trimmed = event.currentTarget.value.trim();
              setName(trimmed || project.name);
              if (!trimmed) setError("Enter a project name.");
              else if (trimmed !== project.name && !(await save(rename(trimmed))))
                setName(project.name);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape" && name !== project.name) {
                event.stopPropagation();
                setName(project.name);
              }
            }}
          />
        </div>
        <IconPicker project={project} save={(icon) => save(setIcon(icon))} onError={setError} />
      </section>
      <h3 className="mx-4 mt-7 mb-3 text-base">New threads</h3>
      <div className="pref-line rounded-xl border border-line bg-panel/40">
        <div>
          <strong>Model</strong>
          <p>
            {!claude.enabled
              ? "Enable Claude Code in Providers to choose a model."
              : unavailable
                ? "This model is unavailable. New threads will use the provider default."
                : models.length
                  ? "Default Claude Code model for new threads in this project."
                  : "Manage visible Claude Code models in Providers."}
          </p>
        </div>
        <Select
          label="Default model"
          disabled={!claude.enabled}
          value={model ?? ""}
          onValueChange={(id) => void save(setModel(id || null))}
          items={[
            { value: "", label: "Provider default" },
            ...models.map((m) => ({ value: m.id, label: m.name })),
            ...(unavailable ? [{ value: model, label: model + " · Unavailable" }] : []),
          ]}
        />
      </div>
      {error && (
        <p role="alert" className="mt-4 text-danger">
          {error}
        </p>
      )}
    </>
  );
}

function IconPicker({
  project,
  save,
  onError,
}: {
  project: Project;
  save: (icon: ProjectIcon) => Promise<boolean>;
  onError: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const icon = project.icon;
  return (
    <div className="pref-line flex-wrap">
      <div>
        <strong>Project icon</strong>
        <p>
          {icon.kind === "automatic"
            ? "Automatic"
            : icon.kind === "logo"
              ? "Imported logo"
              : icon.name}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <ProjectMark project={project} size={24} active />
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger className="secondary" disabled={importing}>
            Choose icon
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner align="end" sideOffset={6} className="z-50">
              <Popover.Popup className="grid w-72 grid-cols-6 gap-1 rounded-lg border border-edge bg-panel p-2 text-ink shadow-xl outline-none">
                <Popover.Title className="sr-only">Project icon</Popover.Title>
                {projectSymbols.map((symbol) => {
                  const Mark = symbols[symbol];
                  return (
                    <button
                      key={symbol}
                      className="icon size-10 aria-pressed:bg-raised aria-pressed:text-ember"
                      aria-label={symbol}
                      title={symbol}
                      aria-pressed={icon.kind === "lucide" && icon.name === symbol}
                      onClick={() => {
                        setOpen(false);
                        void save({ kind: "lucide", name: symbol });
                      }}
                    >
                      <Mark size={18} />
                    </button>
                  );
                })}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
        <button className="secondary" disabled={importing} onClick={() => file.current?.click()}>
          Choose file
        </button>
        {icon.kind !== "automatic" && (
          <button
            className="toolbar"
            disabled={importing}
            onClick={() => void save({ kind: "automatic" })}
          >
            Reset
          </button>
        )}
        <input
          hidden
          ref={file}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={async (event) => {
            const picked = event.target.files?.[0];
            event.target.value = "";
            if (!picked) return;
            setImporting(true);
            try {
              await save(await logo(picked));
            } catch {
              onError("Could not import that logo. Choose a valid PNG, JPEG or WebP up to 5 MB.");
            }
            setImporting(false);
          }}
        />
      </div>
    </div>
  );
}
