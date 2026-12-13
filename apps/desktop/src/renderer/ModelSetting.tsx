import { Popover } from "@base-ui/react/popover";
import type { TextModel } from "@hephaistos/contracts";
import { ChevronDown, Gauge } from "lucide-react";
import { efforts } from "./Effort.tsx";
import { ModelPopover } from "./ModelPopover.tsx";
import { ProviderMark } from "./ProviderControls.tsx";
import { ids, useProviderNames } from "./providers.ts";
import { Select } from "./ui/select.tsx";
import { useModelCatalog } from "./useModelCatalog.ts";

const effortItems = efforts.map(({ value, label }) => ({
  value,
  label: (
    <span className="flex items-center gap-1.5" title="Reasoning effort">
      <Gauge size={15} />
      {label}
    </span>
  ),
}));

export function ModelSetting({
  scope,
  value,
  onChange,
}: {
  scope: "text" | "project" | "claude";
  value: TextModel | undefined;
  onChange: (choice: TextModel | undefined) => void;
}) {
  const catalogs = {
    codex: useModelCatalog("codex", scope === "project"),
    claude: useModelCatalog("claude", scope === "project"),
  };
  const names = useProviderNames();
  const providers = ids.filter((id) =>
    scope === "claude" ? id === "claude" : catalogs[id].preference.enabled,
  );
  const label = scope === "text" ? "Text model" : "Default model";
  const resetLabel = scope === "text" ? "Automatic" : "Provider default";
  const provider = value?.provider ?? providers[0];
  if (!provider) return <span className="shrink-0 text-xs text-muted">No providers enabled</span>;
  const selected = providers.includes(provider)
    ? catalogs[provider].models.find((item) => item.id === value?.model)
    : undefined;
  const name = value ? (selected?.name ?? value.model + " · Unavailable") : resetLabel;
  const title = value ? names[provider] + " · " + name : name;

  return (
    <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5 [&_[data-slot=select-trigger]]:h-8">
      <ModelPopover
        providers={providers}
        catalogs={catalogs}
        provider={provider}
        model={value?.model ?? ""}
        controls={{ kind: "settings", resetLabel, reset: () => onChange(undefined) }}
        onChoose={(id, model) => onChange({ ...value, provider: id, model })}
      >
        <Popover.Trigger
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
          New threads will use the provider default.
        </p>
      )}
      {value && selected && (
        <Select
          label={label + " effort"}
          value={value.effort ?? "auto"}
          items={effortItems}
          onValueChange={(effort) =>
            onChange({
              provider,
              model: value.model,
              ...(effort === "auto" ? {} : { effort }),
            })
          }
        />
      )}
    </div>
  );
}
