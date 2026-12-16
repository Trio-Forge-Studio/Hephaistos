import { Popover } from "@base-ui/react/popover";
import { modelEffort, type Model, type Provider, type TextModel } from "@hephaistos/contracts";
import { ChevronDown, Gauge } from "lucide-react";
import { effortItems } from "./Effort.tsx";
import { ModelPopover } from "./ModelPopover.tsx";
import { ProviderMark } from "./ProviderControls.tsx";
import { ids, useProviderNames } from "./providers.ts";
import { Select } from "./ui/select.tsx";
import { useModelCatalog } from "./useModelCatalog.ts";

export function ModelSetting({
  scope,
  value,
  onChange,
  disabled = false,
}: {
  scope: "text" | "script" | "cleanup" | "project" | Provider;
  disabled?: boolean;
  value: TextModel | undefined;
  onChange: (choice: TextModel | undefined, models?: readonly Model[]) => void;
}) {
  const discover = scope === "project" || scope === "script";
  const catalogs = {
    codex: useModelCatalog("codex", discover),
    claude: useModelCatalog("claude", discover),
  };
  const names = useProviderNames();
  const anyProvider = discover || scope === "text" || scope === "cleanup";
  const providers = ids.filter((id) =>
    anyProvider ? catalogs[id].preference.enabled : id === scope,
  );
  const [label, resetLabel] =
    scope === "script"
      ? ["3D model", "Blender presets"]
      : scope === "text"
        ? ["Text model", "Automatic"]
        : scope === "cleanup"
          ? ["Cleanup model", "Same as text model"]
          : ["Default model", "Provider default"];
  const provider = value?.provider ?? providers[0];
  if (!provider) return <span className="shrink-0 text-xs text-muted">No providers enabled</span>;
  const selected = providers.includes(provider)
    ? catalogs[provider].models.find((item) => item.id === value?.model)
    : undefined;
  const name = value ? (selected?.name ?? value.model + " · Unavailable") : resetLabel;
  const selectedEffort = modelEffort(selected, value?.effort);
  const items = effortItems(selected).map((item) => ({
    value: item.value,
    label: (
      <span className="flex items-center gap-1.5" title="Reasoning effort">
        <Gauge size={15} />
        {item.label}
      </span>
    ),
  }));

  const title = value ? names[provider] + " · " + name : name;

  return (
    <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5 [&_[data-slot=select-trigger]]:h-8">
      <ModelPopover
        disabled={disabled}
        providers={providers}
        catalogs={catalogs}
        provider={provider}
        model={value?.model ?? ""}
        controls={{ kind: "settings", resetLabel, reset: () => onChange(undefined) }}
        onChoose={(id, model) => {
          const effort = modelEffort(
            catalogs[id].models.find((item) => item.id === model),
            id === provider && model === value?.model ? value.effort : undefined,
          );
          onChange(
            { provider: id, model, ...(effort && { effort }) },
            catalogs[id].preference.models,
          );
        }}
      >
        <Popover.Trigger
          disabled={disabled}
          aria-label={label}
          aria-description={title}
          title={title}
          className="flex h-8 min-w-0 max-w-60 items-center gap-2 rounded-md border border-edge bg-panel px-2.5 text-[13px] font-medium whitespace-nowrap text-panel-ink hover:bg-raised hover:text-raised-ink data-popup-open:bg-raised"
        >
          {value && <ProviderMark id={provider} size={15} />}
          <span className="truncate">{name}</span>
          <ChevronDown size={14} className="shrink-0 text-muted" />
        </Popover.Trigger>
      </ModelPopover>
      {value && !selected && (
        <p role="status" className="w-full text-right">
          {scope === "script"
            ? "Choose an available 3D model."
            : scope === "cleanup"
              ? "Cleanup will use the text model."
              : "New threads will use the provider default."}
        </p>
      )}
      {value && selectedEffort && items.length > 1 && (
        <Select
          disabled={disabled}
          label={label + " effort"}
          value={selectedEffort}
          items={items}
          onValueChange={(effort) =>
            onChange({
              provider,
              model: value.model,
              effort,
            })
          }
        />
      )}
    </div>
  );
}
