import { useMessages } from "./i18n/runtime.ts";
import { Popover } from "@base-ui/react/popover";
import {
  modelEffort,
  type Model,
  PermissionMode,
  type Provider,
  type TurnOptions,
} from "@rofoundry/contracts";
import { ChevronUp, Zap, Lock, Pencil, ShieldCheck, ShieldOff } from "lucide-react";
import { useRef, useState, type RefObject } from "react";
import { EffortMeter, EffortSlider, type Effort } from "./Effort.tsx";
import { ModelPopover, type ModelCatalogs } from "./ModelPopover.tsx";

import { ProviderMark } from "./ProviderControls.tsx";
import { useProviderNames } from "./providers.ts";

const modeIcons = {
  ask: Lock,
  acceptEdits: Pencil,
  auto: ShieldCheck,
  full: ShieldOff,
} satisfies Record<PermissionMode, typeof Lock>;

function Permissions({
  mode,
  autoMode,
  onChange,
  disabled = false,
}: {
  mode: PermissionMode;
  autoMode: boolean | undefined;
  onChange: (value: PermissionMode) => void;
  disabled?: boolean;
}) {
  const t = useMessages().models;
  const [preview, setPreview] = useState<PermissionMode>();
  const active = useRef<HTMLButtonElement>(null);
  const modes = t.modes;
  const SelectedIcon = modeIcons[mode];
  const selected = modes[mode];
  const describe = (value: PermissionMode) =>
    value === "auto" && autoMode === false ? t.supervised : modes[value].description;
  const shown = modes[preview ?? mode];
  return (
    <Popover.Root onOpenChange={() => setPreview(undefined)}>
      <Popover.Trigger
        className="permission-trigger"
        disabled={disabled}
        aria-label={t.permissionMode}
        title={selected.label}
        aria-description={describe(mode)}
      >
        <SelectedIcon size={16} />
        <span>{selected.label}</span>
        <ChevronUp size={13} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" sideOffset={6} className="z-50">
          <Popover.Popup
            initialFocus={active}
            className="model-bubble dropdown-glass"
            aria-label={t.permissions}
          >
            <strong className="text-panel-muted">{t.permissions}</strong>
            <div className="permission-switch" onPointerLeave={() => setPreview(undefined)}>
              {PermissionMode.literals.map((value) => {
                const Icon = modeIcons[value];
                const { label } = modes[value];
                return (
                  <button
                    type="button"
                    key={value}
                    ref={mode === value ? active : undefined}
                    aria-label={label}
                    aria-description={describe(value)}
                    aria-pressed={mode === value}
                    onPointerEnter={() => setPreview(value)}
                    onFocus={() => setPreview(value)}
                    onBlur={() => setPreview(undefined)}
                    onClick={() => {
                      setPreview(value);
                      onChange(value);
                    }}
                  >
                    <Icon size={16} />
                  </button>
                );
              })}
            </div>
            <div className="permission-preview mt-2 min-h-14" aria-live="polite">
              <strong>{shown.label}</strong>
              <p className="mt-0.5 text-xs text-panel-muted">{describe(preview ?? mode)}</p>
            </div>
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
  const t = useMessages().models;
  const names = useProviderNames();
  const { model, mode, fast, effort } = settings;
  const name = selected?.name ?? (model ? t.unavailable(model) : names[provider]);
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
      autoMode={selected?.autoMode}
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
                  aria-label={t.fastMode}
                  title={selected?.fast ? t.fastMode : t.fastUnavailable}
                  aria-pressed={fast}
                  onClick={() => configure(provider, { ...settings, fast: !fast })}
                >
                  <Zap size={15} fill="currentColor" />
                  {t.fast}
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
            label={t.composerEffort}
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
