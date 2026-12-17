import { useMessages } from "./i18n/runtime.ts";
import { ArrowUp, FileCode, RotateCcw } from "lucide-react";
import { updateAppearance, useAppearance } from "./appearance.ts";
import { FileChip } from "./FileChip.tsx";
import { chatWidths, fonts, layoutDefaults, monoFonts, rowSizes, typeDefaults } from "./themes.ts";
import { Toggle } from "./ProviderControls.tsx";
import { Select } from "./ui/select.tsx";

function Heading({ title, reset }: { title: "interface" | "typography"; reset: () => void }) {
  const t = useMessages().appearance;
  return (
    <div className="appearance-heading">
      <h2>{t[title]}</h2>
      <button
        className="secondary"
        aria-label={title === "interface" ? t.resetInterface : t.resetTypography}
        onClick={reset}
      >
        <RotateCcw size={14} />
        {t.reset}
      </button>
    </div>
  );
}
function Range({
  name,
  label,
  min,
  max,
}: {
  name: "contrast" | "opacity";
  label: string;
  min: number;
  max: number;
}) {
  const t = useMessages().appearance;
  const value = useAppearance()[name];
  return (
    <div className="pref-line">
      <strong>{label}</strong>
      <div className="flex items-center gap-3">
        <output className="rounded-md border border-line bg-canvas px-2 py-1 text-xs tabular-nums">
          {t.percent(value)}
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
export function InterfaceSettings() {
  const t = useMessages().appearance;
  const prefs = useAppearance();
  return (
    <section className="mt-7" aria-label={t.interface}>
      <Heading title="interface" reset={() => updateAppearance(layoutDefaults)} />
      <div className="setting-group">
        <Range label={t.contrast} name="contrast" min={80} max={145} />
        <Range label={t.opacity} name="opacity" min={40} max={100} />
        <div className="pref-line">
          <strong>{t.width}</strong>
          <Select
            label={t.width}
            value={prefs.width}
            items={chatWidths.map((value) => ({ value, label: t[value] }))}
            onValueChange={(width) => updateAppearance({ width })}
          />
        </div>
        <div className="pref-line">
          <strong>{t.spacing}</strong>
          <Select
            label={t.spacing}
            value={prefs.rows}
            items={rowSizes.map((value) => ({ value, label: t[value] }))}
            onValueChange={(rows) => updateAppearance({ rows })}
          />
        </div>
        <div className="pref-line">
          <strong>{t.branch}</strong>
          <Toggle
            label={t.branch}
            checked={prefs.branch}
            set={(branch) => updateAppearance({ branch })}
          />
        </div>
      </div>
      <div className="interface-sample mt-3" aria-label={t.preview}>
        <div
          className="mx-auto max-w-full"
          style={{ width: prefs.width === "Full" ? "100%" : "calc(var(--chat-width) / 2)" }}
        >
          <div className="mb-4 text-ink">{t.review}</div>
          <div className="composer-glass flex items-center justify-between rounded-xl p-3 pl-4">
            {t.message} <ArrowUp className="rounded-full bg-ember p-1 text-on-ember" size={26} />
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
  const t = useMessages().appearance;
  const prefs = useAppearance();
  return (
    <section className="mt-7" aria-label={t.typography}>
      <Heading title="typography" reset={() => updateAppearance(typeDefaults)} />
      <div className="setting-group">
        <div>
          <div className="pref-line flex-wrap">
            <strong>{t.font}</strong>
            <div className="flex gap-2">
              <Select
                label={t.font}
                value={prefs.font}
                items={fonts.map((value) => ({
                  value,
                  label: value === "System" ? t.system : value,
                }))}
                onValueChange={(font) => updateAppearance({ font })}
              />
              <FontSize
                label={t.fontSize}
                value={prefs.fontSize}
                min={12}
                max={18}
                set={(fontSize) => updateAppearance({ fontSize })}
              />
            </div>
          </div>
          <p className="mx-5 mb-5 rounded-lg border border-line bg-canvas p-4 leading-relaxed">
            {t.changed} <FileChip>RespawnService.ts</FileChip> {t.coins}
          </p>
        </div>
        <div>
          <div className="pref-line flex-wrap">
            <strong>{t.mono}</strong>
            <div className="flex gap-2">
              <Select
                label={t.mono}
                value={prefs.mono}
                items={monoFonts.map((value) => ({ value, label: value }))}
                onValueChange={(mono) => updateAppearance({ mono })}
              />
              <FontSize
                label={t.monoSize}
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
          <strong>{t.wrap}</strong>
          <Toggle label={t.wrap} checked={prefs.wrap} set={(wrap) => updateAppearance({ wrap })} />
        </div>
      </div>
    </section>
  );
}
