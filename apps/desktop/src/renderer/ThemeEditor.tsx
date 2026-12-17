import { useMessages } from "./i18n/runtime.ts";
import * as Schema from "effect/Schema";
import { ArrowUp, CircleCheck, Download, MessageSquare, Moon, Sun, Trash2 } from "lucide-react";
import { useState } from "react";
import { updateAppearance, useAppearance, useMode } from "./appearance.ts";
import { paletteColors } from "./palette.ts";
import { FileChip } from "./FileChip.tsx";
import {
  hex,
  modes,
  removeTheme,
  saveTheme,
  themeFile,
  type Mode,
  type Palette,
  type SavedTheme,
  type Theme,
} from "./themes.ts";

const fields = [
  "canvas",
  "sidebar",
  "panel",
  "selection",
  "bubble",
  "text",
  "accent",
  "code",
  "success",
  "danger",
] as const satisfies readonly (keyof Palette)[];
const valid = Schema.is(hex);
function download(theme: Theme) {
  const href = URL.createObjectURL(new Blob([themeFile(theme)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = href;
  link.download = theme.name.replace(/[^\p{L}\p{N} -]/gu, "_") + ".json";
  link.click();
  URL.revokeObjectURL(href);
}

function ThemeSample({ palette }: { palette: Palette }) {
  const t = useMessages().appearance;
  const prefs = useAppearance();
  const colors = paletteColors(palette, prefs.contrast, prefs.opacity);
  const vars = Object.fromEntries(
    Object.entries(colors).map(([role, value]) => ["--color-" + role, value]),
  );
  return (
    <div className="theme-sample" style={vars}>
      <div className="flex flex-col gap-1 bg-sidebar p-3 text-sidebar-ink">
        <div className="flex items-center gap-2 rounded-md bg-selection px-3 py-2 text-selection-ink">
          <MessageSquare size={14} />
          {t.respawn}
        </div>
        <div className="flex items-center gap-2 px-3 py-2">
          <MessageSquare size={14} />
          {t.glider}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-4 bg-canvas p-4 text-ink">
        <span className="self-end rounded-xl bg-bubble px-4 py-2 text-bubble-ink">{t.keep}</span>
        <div className="flex flex-wrap items-center gap-2">
          <CircleCheck size={16} className="text-success" />
          {t.updated} <FileChip>RespawnService.ts</FileChip>
        </div>
        <div className="flex items-center justify-between rounded-xl border border-edge bg-panel p-2 pl-4 text-panel-muted">
          {t.message} <ArrowUp className="rounded-full bg-ember p-1 text-on-ember" size={24} />
        </div>
      </div>
    </div>
  );
}

export function ThemeEditor({
  initial,
  close,
}: {
  initial: Theme | SavedTheme;
  close: () => void;
}) {
  const t = useMessages().appearance;
  const prefs = useAppearance();
  const current = useMode();
  const [mode, setMode] = useState<Mode>(current);
  const [draft, setDraft] = useState<Theme>(initial);
  const [deleting, confirm] = useState(false);
  const existing = "id" in initial;
  const theme = { ...draft, name: draft.name.trim() };
  const ready = !!theme.name && modes.every((m) => fields.every((key) => valid(theme[m][key])));
  const colors = draft[mode];
  const setColor = (key: keyof Palette, value: string) =>
    setDraft({ ...draft, [mode]: { ...colors, [key]: value } });
  const sample = { ...colors };
  for (const key of fields) if (!valid(colors[key])) sample[key] = initial[mode][key];
  return (
    <div className="pref-content">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <label className="flex-1 font-semibold">
          {t.themeName}
          <input
            maxLength={32}
            autoComplete="off"
            className="font-normal"
            value={draft.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          />
        </label>
        <div className="segment">
          {modes.map((m) => (
            <button
              key={t[m]}
              className="flex items-center gap-2 capitalize"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
            >
              {m === "dark" ? <Moon size={14} /> : <Sun size={14} />}
              {t[m]}
            </button>
          ))}
        </div>
      </div>
      <ThemeSample palette={sample} />
      <div className="theme-fields">
        {fields.map((key) => (
          <div key={key}>
            <label htmlFor={"color-" + key}>{t[key]}</label>
            <input
              aria-label={t.pick(t[key].toLowerCase())}
              type="color"
              value={sample[key]}
              onChange={(event) => setColor(key, event.target.value)}
            />
            <input
              className="font-mono"
              id={"color-" + key}
              aria-label={t.hex(t[key])}
              spellCheck={false}
              aria-invalid={!valid(colors[key])}
              maxLength={7}
              value={colors[key]}
              onChange={(event) => setColor(key, event.target.value)}
            />
          </div>
        ))}
      </div>
      <p role="status" className={"mt-3 text-[13px] " + (ready ? "text-muted" : "text-danger")}>
        {ready ? t.legibility : !theme.name ? t.nameRequired : t.hexRequired}
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        {existing && deleting ? (
          <>
            <strong className="mr-auto">{t.confirmDelete}</strong>
            <button className="secondary" onClick={() => confirm(false)}>
              {t.cancel}
            </button>
            <button
              className="secondary"
              onClick={() => {
                updateAppearance(removeTheme(prefs, initial.id));
                close();
              }}
            >
              {t.deleteTheme}
            </button>
          </>
        ) : (
          <>
            <button className="secondary" disabled={!ready} onClick={() => download(theme)}>
              <Download size={14} />
              {t.exportJson}
            </button>
            {existing && (
              <button
                className="icon"
                aria-label={t.deleteTheme}
                title={t.deleteTheme}
                onClick={() => confirm(true)}
              >
                <Trash2 size={15} />
              </button>
            )}
            <button className="toolbar ml-auto" onClick={close}>
              {t.cancel}
            </button>
            <button
              className="primary"
              disabled={!ready}
              onClick={() => {
                updateAppearance(
                  saveTheme(prefs, { ...theme, id: existing ? initial.id : crypto.randomUUID() }),
                );
                close();
              }}
            >
              {t.save}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
