import { useMessages } from "./i18n/runtime.ts";
import { Copy, Monitor, Moon, Pencil, Plus, Sun, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { InterfaceSettings, TypographySettings } from "./DisplaySettings.tsx";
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
  ["system", Monitor],
  ["light", Sun],
  ["dark", Moon],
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
  const t = useMessages().appearance;
  const prefs = useAppearance();
  const light = themeFor(prefs, "light").light;
  const dark = themeFor(prefs, "dark").dark;
  return (
    <div className="scheme-grid">
      {schemes.map(([scheme, Icon]) => (
        <button
          key={scheme}
          data-scheme={scheme}
          aria-pressed={scheme === prefs.scheme}
          onClick={() => updateAppearance({ scheme })}
        >
          <span aria-hidden className="mini-window">
            {scheme !== "dark" && <Miniature colors={light} />}
            {scheme !== "light" && <Miniature colors={dark} />}
          </span>
          <span className="flex items-center justify-center gap-2">
            <Icon size={14} />
            {t[scheme]}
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
  const t = useMessages().appearance;
  const prefs = useAppearance();
  const both = modes.every((mode) => themeFor(prefs, mode).id === theme.id);
  const name = theme.id === "default" || theme.id === "paper" ? t[theme.id] : theme.name;
  return (
    <div className="theme-card" data-selected={both}>
      <button
        className="theme-pair"
        data-theme-id={theme.id}
        aria-pressed={both}
        title={t.applyBoth(name)}
        onClick={() => updateAppearance({ light: theme.id, dark: theme.id })}
      >
        <strong className="truncate">{name}</strong>
      </button>
      <div className="theme-swatches">
        {modes.map((mode) => {
          const { accent, sidebar, canvas } = theme[mode];
          const title = t.applyMode(name, mode);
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
        aria-label={builtin ? t.duplicate(name) : t.edit(name)}
        title={builtin ? t.duplicateTheme : t.editTheme}
        onClick={() =>
          edit(builtin ? { name: t.copy(name), light: theme.light, dark: theme.dark } : theme)
        }
      >
        {builtin ? <Copy size={14} /> : <Pencil size={14} />}
      </button>
    </div>
  );
}

export function AppearanceSettings() {
  const t = useMessages().appearance;
  const prefs = useAppearance();
  const [draft, edit] = useState<Theme | SavedTheme>();
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const loadFile = async (file: File) => {
    setError("");
    try {
      const theme = file.size <= 64 * 1024 ? readTheme(await file.text()) : undefined;
      if (theme) edit(theme);
      else setError(t.badTheme);
    } catch {
      setError(t.readError);
    }
  };
  if (draft) return <ThemeEditor initial={draft} close={() => edit(undefined)} />;
  return (
    <div className="pref-content appearance-settings">
      <h2>{t.scheme}</h2>
      <SchemePicker />
      <div className="appearance-heading">
        <h2>{t.themes}</h2>
        <button
          className="secondary"
          onClick={() =>
            edit({
              name: t.myTheme,
              light: themeFor(prefs, "light").light,
              dark: themeFor(prefs, "dark").dark,
            })
          }
        >
          <Plus size={14} />
          {t.create}
        </button>
        <button className="secondary" onClick={() => input.current?.click()}>
          <Upload size={14} />
          {t.importFile}
        </button>
        <input
          hidden
          ref={input}
          aria-label={t.importTheme}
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
      <InterfaceSettings />
      <TypographySettings />
    </div>
  );
}
