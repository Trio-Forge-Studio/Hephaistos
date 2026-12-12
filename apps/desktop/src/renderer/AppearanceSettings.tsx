import { useAtomValue } from "@effect/atom-react";
import type { Project } from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ChevronRight,
  Copy,
  Images,
  Monitor,
  Moon,
  Pencil,
  Plus,
  SlidersHorizontal,
  Sun,
  Type,
  Upload,
} from "lucide-react";
import { useRef, useState } from "react";
import { artworkAtom } from "./atoms.ts";
import { artworkNames } from "./ProjectArtwork.tsx";
import { Toggle } from "./ProviderControls.tsx";
import { updateAppearance, useAppearance } from "./appearance.ts";
import {
  builtins,
  modes,
  readTheme,
  themeFor,
  type Palette,
  type SavedTheme,
  type Theme,
} from "./themes.ts";
import { ThemeEditor } from "./ThemeEditor.tsx";
import "./appearance.css";

const schemes = [
  ["system", "System", Monitor],
  ["light", "Light", Sun],
  ["dark", "Dark", Moon],
] as const;

function Miniature({ colors }: { colors: Palette }) {
  return (
    <span className="mini-workspace" style={{ background: colors.canvas, color: colors.text }}>
      <span style={{ background: colors.sidebar }}>
        <i style={{ background: colors.selection }} />
        <i />
        <i />
        <i />
      </span>
      <span>
        <i style={{ background: colors.bubble }} />
        <i />
        <i />
        <span style={{ background: colors.panel }}>
          <i />
          <b style={{ background: colors.accent }} />
        </span>
      </span>
    </span>
  );
}

function SchemePicker() {
  const prefs = useAppearance();
  const light = themeFor(prefs, "light").light;
  const dark = themeFor(prefs, "dark").dark;
  return (
    <div className="scheme-grid">
      {schemes.map(([scheme, name, Icon]) => (
        <button
          key={scheme}
          aria-pressed={scheme === prefs.scheme}
          onClick={() => updateAppearance({ scheme })}
        >
          <span aria-hidden className="mini-window">
            {scheme !== "dark" && <Miniature colors={light} />}
            {scheme !== "light" && <Miniature colors={dark} />}
          </span>
          <span className="flex items-center justify-center gap-2">
            <Icon size={14} />
            {name}
          </span>
        </button>
      ))}
    </div>
  );
}

function ThemeCard({
  theme,
  builtin,
  edit,
}: {
  theme: SavedTheme;
  builtin: boolean;
  edit: (theme: Theme | SavedTheme) => void;
}) {
  const prefs = useAppearance();
  const both = modes.every((mode) => themeFor(prefs, mode).id === theme.id);
  const action = builtin ? "Duplicate" : "Edit";
  return (
    <div className="theme-card" data-selected={both}>
      <button
        className="theme-pair"
        aria-pressed={both}
        title={"Use " + theme.name + " for light and dark"}
        onClick={() => updateAppearance({ light: theme.id, dark: theme.id })}
      >
        <strong className="truncate">{theme.name}</strong>
      </button>
      <div className="theme-swatches">
        {modes.map((mode) => {
          const { accent, sidebar, canvas } = theme[mode];
          const title = "Use " + theme.name + " for " + mode + " mode";
          return (
            <button
              key={mode}
              title={title}
              aria-label={title}
              aria-pressed={themeFor(prefs, mode).id === theme.id}
              data-palette={theme.id}
              data-mode={mode}
              style={
                builtin
                  ? undefined
                  : {
                      background: `radial-gradient(circle at 34% 25%, ${accent}, ${sidebar} 53%, ${canvas})`,
                    }
              }
              onClick={() => updateAppearance({ [mode]: theme.id })}
            />
          );
        })}
      </div>
      <button
        className="icon absolute right-2 bottom-2"
        aria-label={action + " " + theme.name}
        title={action + " theme"}
        onClick={() =>
          edit(
            builtin ? { name: theme.name + " copy", light: theme.light, dark: theme.dark } : theme,
          )
        }
      >
        {builtin ? <Copy size={14} /> : <Pencil size={14} />}
      </button>
    </div>
  );
}

function ProjectChoice({ project }: { project: Project }) {
  const result = useAtomValue(artworkAtom(project.id));
  return (
    <p className="truncate">
      {project.name} ·{" "}
      {AsyncResult.isSuccess(result)
        ? artworkNames[result.value.kind]
        : AsyncResult.isFailure(result)
          ? "Unavailable"
          : "Loading…"}
    </p>
  );
}

export function AppearanceSettings({
  project,
  navigate,
}: {
  project: Project | undefined;
  navigate: (page: "Projects" | "Interface" | "Typography") => void;
}) {
  const prefs = useAppearance();
  const [draft, edit] = useState<Theme | SavedTheme>();
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const loadFile = async (file: File) => {
    setError("");
    try {
      const theme = file.size <= 64 * 1024 ? readTheme(await file.text()) : undefined;
      if (theme) edit(theme);
      else
        setError("Choose a Hephaistos theme JSON file under 64 KB with a name and both palettes.");
    } catch {
      setError("Could not read the theme file.");
    }
  };
  if (draft) return <ThemeEditor initial={draft} close={() => edit(undefined)} />;
  return (
    <div className="pref-content appearance-settings">
      <h2>Color scheme</h2>
      <SchemePicker />
      <div className="appearance-heading">
        <h2>Themes</h2>
        <button
          className="secondary"
          onClick={() =>
            edit({
              name: "My theme",
              light: themeFor(prefs, "light").light,
              dark: themeFor(prefs, "dark").dark,
            })
          }
        >
          <Plus size={14} />
          Create theme
        </button>
        <button className="secondary" onClick={() => input.current?.click()}>
          <Upload size={14} />
          Import
        </button>
        <input
          hidden
          ref={input}
          aria-label="Import theme"
          type="file"
          accept=".json,application/json"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void loadFile(file);
          }}
        />
      </div>
      {error && (
        <p role="alert" className="mb-3 text-danger">
          {error}
        </p>
      )}
      <div className="theme-grid">
        {builtins.map((theme) => (
          <ThemeCard key={theme.id} theme={theme} builtin edit={edit} />
        ))}
        {prefs.custom.map((theme) => (
          <ThemeCard key={theme.id} theme={theme} builtin={false} edit={edit} />
        ))}
      </div>
      <p className="mt-2 text-xs text-muted">
        Choose a card for both modes or a swatch for light or dark only.
      </p>
      <h2 className="mt-6">Artwork</h2>
      <div className="setting-group">
        <div className="pref-line">
          <div>
            <strong>Sidebar artwork</strong>
            <p>Show each project’s image in the sidebar.</p>
          </div>
          <Toggle
            label="Show sidebar artwork"
            checked={prefs.art}
            set={(art) => updateAppearance({ art })}
          />
        </div>
        {project && (
          <div className="pref-line">
            <div className="min-w-0">
              <strong>Project artwork</strong>
              <ProjectChoice project={project} />
            </div>
            <button className="secondary" onClick={() => navigate("Projects")}>
              <Images size={15} />
              Customize
            </button>
          </div>
        )}
      </div>
      <div className="mt-4 flex gap-3">
        {(
          [
            ["Interface", SlidersHorizontal],
            ["Typography", Type],
          ] as const
        ).map(([name, Icon]) => (
          <button key={name} className="secondary flex-1" onClick={() => navigate(name)}>
            <Icon size={15} />
            {name}
            <ChevronRight size={14} className="ml-auto" />
          </button>
        ))}
      </div>
    </div>
  );
}
