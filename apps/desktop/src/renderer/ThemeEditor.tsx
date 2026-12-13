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
  ["canvas", "Transcript"],
  ["sidebar", "Thread history"],
  ["panel", "Panels"],
  ["selection", "Selected row"],
  ["bubble", "Your messages"],
  ["text", "Text"],
  ["accent", "Accent"],
  ["code", "Code"],
  ["success", "Success"],
  ["danger", "Error"],
] as const satisfies readonly (readonly [keyof Palette, string])[];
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
          Checkpoint respawn
        </div>
        <div className="flex items-center gap-2 px-3 py-2">
          <MessageSquare size={14} />
          Glider physics
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-4 bg-canvas p-4 text-ink">
        <span className="self-end rounded-xl bg-bubble px-4 py-2 text-bubble-ink">
          Keep my coins.
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <CircleCheck size={16} className="text-success" />
          Updated <FileChip>RespawnService.ts</FileChip>
        </div>
        <div className="flex items-center justify-between rounded-xl border border-edge bg-panel p-2 pl-4 text-panel-muted">
          Message Claude… <ArrowUp className="rounded-full bg-ember p-1 text-on-ember" size={24} />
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
  const prefs = useAppearance();
  const current = useMode();
  const [mode, setMode] = useState<Mode>(current);
  const [draft, setDraft] = useState<Theme>(initial);
  const [deleting, confirm] = useState(false);
  const existing = "id" in initial;
  const theme = { ...draft, name: draft.name.trim() };
  const ready = !!theme.name && modes.every((m) => fields.every(([key]) => valid(theme[m][key])));
  const colors = draft[mode];
  const setColor = (key: keyof Palette, value: string) =>
    setDraft({ ...draft, [mode]: { ...colors, [key]: value } });
  const sample = { ...colors };
  for (const [key] of fields) if (!valid(colors[key])) sample[key] = initial[mode][key];
  return (
    <div className="pref-content">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <label className="flex-1 font-semibold">
          Theme name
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
              key={m}
              className="flex items-center gap-2 capitalize"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
            >
              {m === "dark" ? <Moon size={14} /> : <Sun size={14} />}
              {m}
            </button>
          ))}
        </div>
      </div>
      <ThemeSample palette={sample} />
      <div className="theme-fields">
        {fields.map(([key, label]) => (
          <div key={key}>
            <label htmlFor={"color-" + key}>{label}</label>
            <input
              aria-label={"Pick " + label.toLowerCase()}
              type="color"
              value={sample[key]}
              onChange={(event) => setColor(key, event.target.value)}
            />
            <input
              className="font-mono"
              id={"color-" + key}
              aria-label={label + " hex"}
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
        {ready
          ? "Text colors adjust for legibility. Both palettes are saved on this device."
          : !theme.name
            ? "Name your theme."
            : "Use six-digit hex colors such as #FF8A4C in both palettes."}
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        {existing && deleting ? (
          <>
            <strong className="mr-auto">Delete this theme?</strong>
            <button className="secondary" onClick={() => confirm(false)}>
              Cancel
            </button>
            <button
              className="secondary"
              onClick={() => {
                updateAppearance(removeTheme(prefs, initial.id));
                close();
              }}
            >
              Delete theme
            </button>
          </>
        ) : (
          <>
            <button className="secondary" disabled={!ready} onClick={() => download(theme)}>
              <Download size={14} />
              Export JSON
            </button>
            {existing && (
              <button
                className="icon"
                aria-label="Delete theme"
                title="Delete theme"
                onClick={() => confirm(true)}
              >
                <Trash2 size={15} />
              </button>
            )}
            <button className="toolbar ml-auto" onClick={close}>
              Cancel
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
              Save theme
            </button>
          </>
        )}
      </div>
    </div>
  );
}
