import { useMessages, registry, messagesAtom } from "./i18n/runtime.ts";
import { useState, type PointerEvent } from "react";
import { modelEffort, type Model, type ReasoningEffort } from "@rofoundry/contracts";

export type Effort = ReasoningEffort;
type Control = {
  model: Model | undefined;
  value: Effort | undefined;
  onChange: (value: Effort) => void;
};

export function effortItems(model: Model | undefined, t = registry.get(messagesAtom).models) {
  return (model?.efforts ?? []).map((value) => ({
    value,
    label: t.efforts[value],
  }));
}

export function EffortMeter({
  model,
  value,
  onChange,
  label,
  compact = false,
  disabled = false,
}: Control & {
  label: string;
  compact?: boolean;
  disabled?: boolean;
}) {
  const [preview, setPreview] = useState<number>();
  const t = useMessages().models;
  const efforts = effortItems(model, t);
  const last = efforts.length - 1;
  if (last < 1) return null;
  const selected = modelEffort(model, value);
  const current = efforts.findIndex((item) => item.value === selected);
  const index = preview !== undefined && preview <= last ? preview : current;

  function point(event: PointerEvent<HTMLSpanElement>) {
    if (disabled || !event.isPrimary) return;
    const target = event.currentTarget;
    const { left, width } = target.getBoundingClientRect();
    const next = Math.min(
      last,
      Math.max(0, Math.floor(((event.clientX - left) * efforts.length) / width)),
    );
    setPreview(next);
    const item = efforts[next];
    if (item && target.hasPointerCapture(event.pointerId)) onChange(item.value);
  }
  return (
    <span className={compact ? "effort-meter compact" : "effort-meter"}>
      <span aria-hidden="true">{efforts[index]?.label}</span>
      <span
        className="effort-bars"
        role="slider"
        aria-label={label}
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={current}
        aria-valuetext={efforts[current]?.label}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0 || !event.isPrimary) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          point(event);
        }}
        onPointerMove={point}
        onPointerEnter={point}
        onPointerLeave={() => setPreview(undefined)}
        onLostPointerCapture={() => setPreview(undefined)}
        onKeyDown={(event) => {
          if (disabled) return;
          const steps: Record<string, number> = {
            ArrowRight: current + 1,
            ArrowUp: current + 1,
            ArrowLeft: current - 1,
            ArrowDown: current - 1,
            Home: 0,
            End: last,
          };
          const next = steps[event.key];
          if (next === undefined) return;
          event.preventDefault();
          event.stopPropagation();
          setPreview(undefined);
          const item = efforts[Math.max(0, Math.min(last, next))];
          if (item) onChange(item.value);
        }}
      >
        {efforts.map((item, i) => (
          <i
            key={item.value}
            style={{
              height: compact ? 3 + (6.5 * i) / last : 4 + (9 * i) / last,
              opacity: i <= index ? 1 : 0.23,
            }}
          />
        ))}
      </span>
    </span>
  );
}

export function EffortSlider({ model, value, onChange }: Control) {
  const t = useMessages().models;
  const efforts = effortItems(model, t);
  const last = efforts.length - 1;
  if (last < 1) return null;
  const index = efforts.findIndex((item) => item.value === value);
  return (
    <div className="effort-slider" data-long={last >= 4}>
      <div className="effort-track">
        <div
          className="effort-progress"
          style={{ width: "calc((100% - var(--track-height)) * " + index / last + ")" }}
        />
        <div className="flex h-full items-center justify-between">
          {efforts.map((item) => (
            <i key={item.value} className="size-1 rounded-full bg-current opacity-30" />
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={last}
          value={index}
          aria-label={t.reasoning}
          aria-valuetext={efforts[index]?.label}
          onChange={(e) => {
            const item = efforts[e.target.valueAsNumber];
            if (item) onChange(item.value);
          }}
        />
      </div>
      <div className="effort-labels">
        {efforts.map((item, i) => (
          <button
            type="button"
            key={item.value}
            aria-pressed={item.value === value}
            style={{ left: (i / last) * 100 + "%" }}
            onClick={() => onChange(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}
