import { Popover } from "@base-ui/react/popover";
import {
  modelEffort,
  type Model,
  type PermissionMode,
  type Provider,
  type TurnOptions,
} from "@hephaistos/contracts";
import { ChevronUp, Eye, Lock, Zap } from "lucide-react";
import type { RefObject } from "react";
import { EffortMeter, EffortSlider, type Effort } from "./Effort.tsx";
import { ModelPopover, type ModelCatalogs } from "./ModelPopover.tsx";
import { ProviderMark } from "./ProviderControls.tsx";
import { useProviderNames } from "./providers.ts";

const modes = [
  { value: "ask", label: "Ask first" },
  { value: "review", label: "Review only" },
] satisfies { value: PermissionMode; label: string }[];

function Permissions({
  mode,
  onChange,
  disabled = false,
}: {
  mode: PermissionMode;
  onChange: (value: PermissionMode) => void;
  disabled?: boolean;
}) {
  return (
    <Popover.Root>
      <Popover.Trigger
        className="permission-trigger"
        disabled={disabled}
        aria-label="Permission mode"
        title="Permission mode"
      >
        {mode === "ask" ? <Lock size={16} /> : <Eye size={16} />}
        <span>{modes.find((item) => item.value === mode)?.label}</span>
        <ChevronUp size={13} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" sideOffset={6} className="z-50">
          <Popover.Popup className="model-bubble dropdown-glass" aria-label="Permissions">
            <strong>Permissions</strong>
            <div
              className="permission-switch"
              onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                const { left, width } = event.currentTarget.getBoundingClientRect();
                onChange(event.clientX < left + width / 2 ? "ask" : "review");
              }}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                const { left, width } = event.currentTarget.getBoundingClientRect();
                onChange(event.clientX < left + width / 2 ? "ask" : "review");
              }}
            >
              {modes.map(({ label, value }) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={mode === value}
                  onClick={() => onChange(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-panel-muted">
              {mode === "ask"
                ? "Ask before editing files, running commands or using Studio tools."
                : "Inspect code and read memory. Edits, commands and Studio tools are blocked."}
            </p>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

type Props = {
  anchor: RefObject<HTMLDivElement | null>;
  label: string;
  disabled: boolean;
  providers: readonly Provider[];
  catalogs: ModelCatalogs;
  selected: Model | undefined;
  provider: Provider;
  settings: TurnOptions & { mode: PermissionMode; model: string; fast: boolean };
  configure: (id: Provider, settings: TurnOptions) => void;
};

export function ModelPicker({
  anchor,
  label,
  disabled,
  providers,
  catalogs,
  selected,
  provider,
  settings,
  configure,
}: Props) {
  const names = useProviderNames();
  const { model, mode, fast, effort } = settings;
  const name = selected?.name ?? (model ? model + " · Unavailable" : names[provider]);
  function choose(id: Provider, key: string, next?: Effort) {
    const level = modelEffort(
      catalogs[id].models.find((item) => item.id === key),
      next ?? (id === provider && key === model ? effort : undefined),
    );
    configure(id, {
      mode,
      model: key,
      fast: fast && id === provider && key === model,
      ...(level && { effort: level }),
    });
  }
  const setEffort = (value: Effort) => choose(provider, model, value);
  const permissions = (
    <Permissions
      mode={mode}
      disabled={disabled}
      onChange={(next) => configure(provider, { ...settings, mode: next })}
    />
  );
  return (
    <>
      <ModelPopover
        disabled={disabled}
        providers={providers}
        catalogs={catalogs}
        provider={provider}
        model={model}
        onChoose={choose}
        controls={{
          kind: "composer",
          anchor,
          effort,
          footer: (
            <>
              {effort && (selected?.efforts?.length ?? 0) > 1 && (
                <div className="model-effort">
                  <div className="mb-1.5 flex h-4 items-center gap-1.5">
                    <ProviderMark id={provider} size={14} />
                    <span className="truncate">{name}</span>
                  </div>
                  <EffortSlider model={selected} value={effort} onChange={setEffort} />
                </div>
              )}
              <div className="model-tools">
                <button
                  type="button"
                  disabled={!selected?.fast}
                  aria-label="Fast mode"
                  title={selected?.fast ? "Fast mode" : "Fast mode unavailable for this model"}
                  aria-pressed={fast}
                  onClick={() => configure(provider, { ...settings, fast: !fast })}
                >
                  <Zap size={15} fill="currentColor" />
                  Fast
                </button>
                {permissions}
              </div>
            </>
          ),
        }}
      >
        <div className="model-control">
          <Popover.Trigger disabled={disabled} aria-label={label} title={name}>
            <ProviderMark id={provider} size={16} />
            <span className="truncate">{name}</span>
          </Popover.Trigger>
          <EffortMeter
            key={provider + ":" + model}
            label="Composer effort"
            model={selected}
            value={effort}
            onChange={setEffort}
            compact
            disabled={disabled}
          />
          {fast && <Zap size={15} fill="currentColor" className="text-warning" />}
          <ChevronUp size={13} className="opacity-80" />
        </div>
      </ModelPopover>
      {permissions}
    </>
  );
}
