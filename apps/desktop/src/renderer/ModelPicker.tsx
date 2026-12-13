import { Popover } from "@base-ui/react/popover";
import type { Model, PermissionMode, Provider, TurnOptions } from "@hephaistos/contracts";
import { Check, ChevronUp, Eye, Lock, Plus, Search, Star, X, Zap } from "lucide-react";
import { useRef, useState, type RefObject } from "react";
import { EffortMeter, EffortSlider, type Effort } from "./Effort.tsx";
import { toggleFavorite, type Preference } from "./modelPreferences.ts";
import { ProviderMark } from "./ProviderControls.tsx";
import { CustomModelForm } from "./ProviderModels.tsx";
import { change, useProviderNames } from "./providers.ts";
import "./model-picker.css";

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
  catalogs: Record<Provider, { preference: Preference; models: readonly Model[] }>;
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
  const { model, mode, fast, effort = "auto" } = settings;
  const name = selected?.name ?? (model ? model + " · Unavailable" : names[provider]);
  const [tab, setTab] = useState<Provider | "favorites">(provider);
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [adding, setAdding] = useState(false);
  const destination = tab === "favorites" ? provider : tab;
  function show(next: typeof tab) {
    setTab(next);
    setSearch("");
    if (list.current) list.current.scrollTop = 0;
  }
  function choose(id: Provider, key: string, next: Effort = effort) {
    configure(id, {
      mode,
      model: key,
      fast: fast && id === provider && key === model,
      ...(next === "auto" ? {} : { effort: next }),
    });
    if (tab !== "favorites" && (id !== provider || key !== model)) setTab(id);
  }
  const setEffort = (value: Effort) => choose(provider, model, value);
  const permissions = (
    <Permissions
      mode={mode}
      disabled={disabled}
      onChange={(next) => configure(provider, { ...settings, mode: next })}
    />
  );
  const rows = providers
    .flatMap((id) => {
      const { preference, models } = catalogs[id];
      const options =
        id === provider && model && !selected ? [{ id: model, name }, ...models] : models;
      return options.map((item) => ({
        id: item.id,
        name: item.name,
        provider: id,
        favorite: !!preference.favorites?.includes(item.id),
      }));
    })
    .filter((item) =>
      query
        ? [names[item.provider], item.name, item.id].join(" ").toLowerCase().includes(query)
        : tab === "favorites"
          ? item.favorite
          : item.provider === tab,
    );

  return (
    <>
      <Popover.Root
        onOpenChange={(open) => {
          if (open) show(provider);
        }}
      >
        <div className="model-control">
          <Popover.Trigger disabled={disabled} aria-label={label} title={name}>
            <ProviderMark id={provider} size={16} />
            <span className="truncate">{name}</span>
          </Popover.Trigger>
          <EffortMeter
            label="Composer effort"
            value={effort}
            onChange={setEffort}
            compact
            disabled={disabled}
          />
          {fast && <Zap size={15} fill="currentColor" className="text-warning" />}
          <ChevronUp size={13} className="opacity-80" />
        </div>
        {!disabled && (
          <Popover.Portal>
            <Popover.Positioner
              className="z-50"
              anchor={anchor}
              side="top"
              align="start"
              sideOffset={11}
              collisionPadding={{ top: 50, right: 10, bottom: 10, left: 10 }}
            >
              <Popover.Popup
                initialFocus={input}
                className="model-picker dropdown-glass"
                aria-label="Model picker"
                onKeyDown={(event) => {
                  if (event.key === "Escape" && search && !adding) {
                    event.stopPropagation();
                    show(tab);
                    input.current?.focus();
                  }
                }}
              >
                <div className="model-search">
                  <Search size={15} />
                  <input
                    ref={input}
                    aria-label="Search models"
                    placeholder="Search models…"
                    autoComplete="off"
                    spellCheck={false}
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value);
                      if (list.current) list.current.scrollTop = 0;
                    }}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) return;
                      const first = list.current?.querySelector<HTMLButtonElement>(
                        ".model-choice:not(:disabled)",
                      );
                      if (event.key === "ArrowDown") {
                        event.preventDefault();
                        first?.focus();
                      }
                      if (event.key === "Enter") {
                        event.preventDefault();
                        first?.click();
                      }
                    }}
                  />
                  {search ? (
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => {
                        show(tab);
                        input.current?.focus();
                      }}
                    >
                      <X size={14} />
                    </button>
                  ) : (
                    <Popover.Close aria-label="Close picker">Esc</Popover.Close>
                  )}
                </div>
                <div className="model-tabs">
                  <button
                    type="button"
                    title="Favorites"
                    aria-label="Favorites"
                    aria-pressed={!query && tab === "favorites"}
                    onClick={() => show("favorites")}
                  >
                    <Star size={17} fill="currentColor" />
                  </button>
                  {providers.map((id) => (
                    <button
                      type="button"
                      key={id}
                      title={names[id]}
                      aria-label={names[id]}
                      aria-pressed={!query && tab === id}
                      onClick={() => show(id)}
                    >
                      <ProviderMark id={id} size={17} />
                    </button>
                  ))}
                  <Popover.Root open={adding} onOpenChange={setAdding}>
                    <Popover.Trigger
                      className="ml-auto"
                      title="Add a custom model"
                      aria-label="Add a custom model"
                    >
                      <Plus size={17} />
                    </Popover.Trigger>
                    <Popover.Portal>
                      <Popover.Positioner className="z-50" align="end" sideOffset={5}>
                        <Popover.Popup
                          className="model-bubble dropdown-glass"
                          aria-label="Add a custom model"
                        >
                          <strong>Add a model to {names[destination]}</strong>
                          <CustomModelForm
                            id={destination}
                            pref={catalogs[destination].preference}
                            onCancel={() => setAdding(false)}
                            onAdd={(key) => {
                              setAdding(false);
                              show(destination);
                              choose(destination, key);
                            }}
                          />
                        </Popover.Popup>
                      </Popover.Positioner>
                    </Popover.Portal>
                  </Popover.Root>
                </div>
                <div
                  className="model-list"
                  ref={list}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                    event.preventDefault();
                    const choices = Array.from(
                      event.currentTarget.querySelectorAll<HTMLButtonElement>(
                        ".model-choice:not(:disabled)",
                      ),
                    );
                    const index = choices.findIndex((button) =>
                      button.parentElement?.contains(document.activeElement),
                    );
                    if (event.key === "ArrowUp") (choices[index - 1] ?? input.current)?.focus();
                    else choices[index + 1]?.focus();
                  }}
                >
                  {rows.map((item) => {
                    const active = item.provider === provider && item.id === model;
                    const unavailable = active && !!model && !selected;
                    return (
                      <div key={item.provider + ":" + item.id} className="model-picker-row">
                        <button
                          type="button"
                          className="model-choice"
                          disabled={unavailable}
                          title={item.name}
                          aria-pressed={active}
                          onClick={() => choose(item.provider, item.id)}
                        >
                          <ProviderMark id={item.provider} size={15} />
                          <span className="truncate">{item.name}</span>
                          {active && <Check size={13} strokeWidth={2.2} />}
                        </button>
                        {!unavailable && (
                          <EffortMeter
                            label={item.name + " effort"}
                            value={effort}
                            onChange={(value) => choose(item.provider, item.id, value)}
                          />
                        )}
                        {!unavailable && (
                          <button
                            type="button"
                            className="model-favorite"
                            aria-label={"Favorite " + item.name}
                            aria-pressed={item.favorite}
                            onClick={() =>
                              change(
                                item.provider,
                                toggleFavorite(catalogs[item.provider].preference, item.id),
                              )
                            }
                          >
                            <Star size={14} fill={item.favorite ? "currentColor" : "none"} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {!rows.length && (
                    <div className="grid h-full place-content-center justify-items-center gap-2 text-panel-muted">
                      {query
                        ? "No matching models"
                        : tab === "favorites"
                          ? "Star a model to add it here."
                          : "No visible models for " + names[tab] + "."}
                      {query || tab === "favorites" ? (
                        <button type="button" className="secondary" onClick={() => show(provider)}>
                          {query ? "Clear search" : "Browse models"}
                        </button>
                      ) : (
                        <button type="button" className="secondary" onClick={() => setAdding(true)}>
                          Add custom model
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <div className="model-effort">
                  <div className="mb-1.5 flex h-4 items-center gap-1.5">
                    <ProviderMark id={provider} size={14} />
                    <span className="truncate">{name}</span>
                  </div>
                  <EffortSlider value={effort} onChange={setEffort} />
                </div>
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
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        )}
      </Popover.Root>
      {permissions}
    </>
  );
}
