import { ArrowUp, FileCode, RotateCcw } from "lucide-react";
import { updateAppearance, useAppearance } from "./appearance.ts";
import {
  chatWidths,
  fonts,
  layoutDefaults,
  monoFonts,
  rowSizes,
  typeDefaults,
  widths,
} from "./themes.ts";
import { Toggle } from "./ProviderControls.tsx";
import { Select } from "./ui/select.tsx";

function Heading({ title, reset }: { title: string; reset: () => void }) {
  return (
    <div className="appearance-heading">
      <h2>{title}</h2>
      <button className="secondary" aria-label={"Reset " + title.toLowerCase()} onClick={reset}>
        <RotateCcw size={14} />
        Reset
      </button>
    </div>
  );
}
function Range({
  name,
  label,
  description,
  min,
  max,
}: {
  name: "contrast" | "opacity";
  label: string;
  description: string;
  min: number;
  max: number;
}) {
  const value = useAppearance()[name];
  return (
    <div className="pref-line">
      <div>
        <strong>{label}</strong>
        <p>{description}</p>
      </div>
      <div className="flex items-center gap-3">
        <output className="rounded-md border border-line bg-canvas px-2 py-1 text-xs tabular-nums">
          {value}%
        </output>
        <input
          type="range"
          className="appearance-range"
          style={{ backgroundSize: ((value - min) / (max - min)) * 100 + "% 100%" }}
          aria-label={label}
          min={min}
          max={max}
          value={value}
          onChange={(event) => updateAppearance({ [name]: event.target.valueAsNumber })}
        />
      </div>
    </div>
  );
}
function choices<T extends string>(labels: readonly T[]) {
  return labels.map((value) => ({ value, label: value }));
}
export function InterfaceSettings() {
  const prefs = useAppearance();
  return (
    <section className="mt-7" aria-label="Interface">
      <Heading title="Interface" reset={() => updateAppearance(layoutDefaults)} />
      <div className="setting-group">
        <Range
          label="Contrast"
          name="contrast"
          min={80}
          max={145}
          description="Adjust borders and secondary text."
        />
        <Range
          label="Glass opacity"
          name="opacity"
          min={40}
          max={100}
          description="Adjust the composer and dialogs."
        />
        <div className="pref-line">
          <div>
            <strong>Chat width</strong>
            <p>Limit the width of messages and the composer.</p>
          </div>
          <Select
            label="Chat width"
            value={prefs.width}
            items={choices(chatWidths)}
            onValueChange={(width) => updateAppearance({ width })}
          />
        </div>
        <div className="pref-line">
          <div>
            <strong>Thread rows</strong>
            <p>Change the spacing in the sidebar.</p>
          </div>
          <Select
            label="Thread rows"
            value={prefs.rows}
            items={choices(rowSizes)}
            onValueChange={(rows) => updateAppearance({ rows })}
          />
        </div>
        <div className="pref-line">
          <div>
            <strong>Branch name</strong>
            <p>Show the branch below the thread title.</p>
          </div>
          <Toggle
            label="Show branch name"
            checked={prefs.branch}
            set={(branch) => updateAppearance({ branch })}
          />
        </div>
      </div>
      <div className="interface-sample mt-3" aria-label="Chat preview">
        <div
          className="mx-auto"
          style={{
            width: prefs.width === "Full" ? "100%" : parseInt(widths[prefs.width]) / 2 + "px",
            maxWidth: "100%",
          }}
        >
          <div className="mb-4 text-ink">The change is ready to review.</div>
          <div className="flex items-center justify-between rounded-xl border border-edge bg-glass p-3 pl-4 text-glass-ink shadow-lg backdrop-blur-md">
            Message Claude…{" "}
            <ArrowUp className="rounded-full bg-ember p-1 text-on-ember" size={26} />
          </div>
        </div>
      </div>
    </section>
  );
}
function FontSize({
  label,
  value,
  min,
  max,
  set,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  set: (value: number) => void;
}) {
  const items = Array.from({ length: max - min + 1 }, (_, i) => ({
    label: i + min + " px",
    value: String(i + min),
  }));
  return (
    <Select
      label={label}
      value={String(value)}
      items={items}
      onValueChange={(v) => set(Number(v))}
    />
  );
}

export function TypographySettings() {
  const prefs = useAppearance();
  return (
    <section className="mt-7" aria-label="Typography">
      <Heading title="Typography" reset={() => updateAppearance(typeDefaults)} />
      <div className="setting-group">
        <div>
          <div className="pref-line flex-wrap">
            <div>
              <strong>Interface font</strong>
              <p>Messages, navigation and controls.</p>
            </div>
            <div className="flex gap-2">
              <Select
                label="Interface font"
                value={prefs.font}
                items={choices(fonts)}
                onValueChange={(font) => updateAppearance({ font })}
              />
              <FontSize
                label="Interface font size"
                value={prefs.fontSize}
                min={12}
                max={18}
                set={(fontSize) => updateAppearance({ fontSize })}
              />
            </div>
          </div>
          <p className="mx-5 mb-5 rounded-lg border border-line bg-canvas p-4 leading-relaxed">
            I changed <code className="text-code">RespawnService.ts</code> so players keep their
            coins when they fall off the island.
          </p>
        </div>
        <div>
          <div className="pref-line flex-wrap">
            <div>
              <strong>Monospace font</strong>
              <p>Code, branches and diffs.</p>
            </div>
            <div className="flex gap-2">
              <Select
                label="Monospace font"
                value={prefs.mono}
                items={choices(monoFonts)}
                onValueChange={(mono) => updateAppearance({ mono })}
              />
              <FontSize
                label="Monospace font size"
                value={prefs.monoSize}
                min={11}
                max={16}
                set={(monoSize) => updateAppearance({ monoSize })}
              />
            </div>
          </div>
          <div className="mx-5 mb-5 overflow-hidden rounded-lg border border-line bg-canvas">
            <div className="flex items-center gap-2 border-b border-line px-4 py-2">
              <FileCode size={14} className="text-code" />
              RespawnService.ts<span className="ml-auto text-danger">−1</span>
              <span className="text-success">+1</span>
            </div>
            <pre className="type-sample">
              <span>
                {" "}
                <b className="text-code">function</b> respawn(player) {"{"}
              </span>
              <span className="bg-danger/10 text-danger">− spawnAt(player, dock)</span>
              <span className="bg-success/10 text-success">
                + spawnAt(player, getLastCheckpoint(player) ?? dock)
              </span>
              <span>{"  }"}</span>
            </pre>
          </div>
        </div>
        <div className="pref-line">
          <div>
            <strong>Word wrap</strong>
            <p>Wrap long lines in code and file previews.</p>
          </div>
          <Toggle
            label="Word wrap"
            checked={prefs.wrap}
            set={(wrap) => updateAppearance({ wrap })}
          />
        </div>
      </div>
    </section>
  );
}
