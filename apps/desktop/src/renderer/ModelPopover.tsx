import { Popover } from "@base-ui/react/popover";
import type { Model, Provider, ProviderInfo } from "@rofoundry/contracts";
import { Check, Plus, Search, Star, X } from "lucide-react";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { CustomModelForm } from "./CustomModelForm.tsx";
import { EffortMeter, type Effort } from "./Effort.tsx";
import { toggleFavorite, type Preference } from "./modelPreferences.ts";
import { ProviderMark } from "./ProviderControls.tsx";
import { InstallProvider } from "./InstallProvider.tsx";
import { change, useProviderNames } from "./providers.ts";
import "./model-picker.css";

export type ModelCatalogs = Record<
  Provider,
  { preference: Preference; models: readonly Model[]; status: ProviderInfo["status"] | undefined }
>;

type Controls =
  | {
      kind: "composer";
      anchor: RefObject<HTMLDivElement | null>;
      effort: Effort | undefined;
      footer: ReactNode;
    }
  | { kind: "settings"; resetLabel: string; reset: () => void };

export function ModelPopover({
  children,
  providers,
  catalogs,
  provider,
  model,
  controls,
  onChoose,
  disabled = false,
}: {
  children: ReactNode;
  providers: readonly Provider[];
  catalogs: ModelCatalogs;
  provider: Provider;
  model: string;
  controls: Controls;
  onChoose: (id: Provider, key: string, effort?: Effort) => void;
  disabled?: boolean;
}) {
  const names = useProviderNames();
  const [open, setOpen] = useState(false);
  const initial = providers.includes(provider) ? provider : (providers[0] ?? provider);
  const unavailable = !!model && !catalogs[provider].models.some((item) => item.id === model);
  const [tab, setTab] = useState<Provider | "favorites">(initial);
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [adding, setAdding] = useState(false);
  const destination = tab === "favorites" ? initial : tab;
  const selectedTab = !query && tab !== "favorites" && providers.includes(tab) ? tab : undefined;
  const status = selectedTab && catalogs[selectedTab].status;
  function show(next: typeof tab) {
    setTab(next);
    setSearch("");
    if (list.current) list.current.scrollTop = 0;
  }
  function emptyList() {
    if (!providers.length) return "No providers enabled";
    if (query || tab === "favorites")
      return (
        <>
          {query ? "No matching models" : "Star a model to add it here."}
          <button type="button" className="secondary" onClick={() => show(initial)}>
            {query ? "Clear search" : "Browse models"}
          </button>
        </>
      );
    if (status === "signedOut") return "Sign in to " + names[tab] + " in Settings → Providers.";
    return (
      <>
        No visible models for {names[tab]}.
        <button type="button" className="secondary" onClick={() => setAdding(true)}>
          Add custom model
        </button>
      </>
    );
  }
  function choose(id: Provider, key: string, next?: Effort) {
    onChoose(id, key, next);
    if (controls.kind === "settings") setOpen(false);
    else if (tab !== "favorites" && (id !== provider || key !== model)) setTab(id);
  }
  const rows = providers
    .flatMap((id) => {
      const { preference, models } = catalogs[id];
      const options =
        id === provider && unavailable
          ? [{ id: model, name: model + " · Unavailable" }, ...models]
          : models;
      return options.map((item) => ({
        id: item.id,
        name: item.name,
        model: item,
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
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) show(initial);
      }}
    >
      {children}
      {!disabled && (
        <Popover.Portal>
          <Popover.Positioner
            className="z-50"
            {...(controls.kind === "composer"
              ? { anchor: controls.anchor, side: "top", align: "start", sideOffset: 11 }
              : { side: "bottom", align: "end", sideOffset: 5 })}
            collisionPadding={{ top: 50, right: 10, bottom: 10, left: 10 }}
          >
            <Popover.Popup
              initialFocus={input}
              className="model-picker dropdown-glass"
              data-context={controls.kind}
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
                {providers.length > 0 && (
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
                )}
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
                {selectedTab && status === "notInstalled" && (
                  <div className={rows.length ? "py-2" : "grid h-full place-content-center"}>
                    <InstallProvider provider={selectedTab} />
                  </div>
                )}
                {rows.map((item) => {
                  const active = item.provider === provider && item.id === model;
                  const disabledChoice = active && unavailable;
                  return (
                    <div key={item.provider + ":" + item.id} className="model-picker-row">
                      <button
                        type="button"
                        className="model-choice"
                        disabled={disabledChoice}
                        title={names[item.provider] + " · " + item.name}
                        aria-description={names[item.provider]}
                        aria-pressed={active}
                        onClick={() => choose(item.provider, item.id)}
                      >
                        <ProviderMark id={item.provider} size={15} />
                        <span className="truncate">{item.name}</span>
                        {active && <Check size={13} strokeWidth={2.2} />}
                      </button>
                      {!disabledChoice && controls.kind === "composer" && (
                        <EffortMeter
                          label={item.name + " effort"}
                          model={item.model}
                          value={active ? controls.effort : undefined}
                          onChange={(value) => choose(item.provider, item.id, value)}
                        />
                      )}
                      {!disabledChoice && (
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
                {!rows.length && status !== "notInstalled" && (
                  <div className="grid h-full place-content-center justify-items-center gap-2 text-panel-muted">
                    {emptyList()}
                  </div>
                )}
              </div>

              {controls.kind === "composer" ? (
                controls.footer
              ) : (
                <div className="border-t border-line p-2">
                  <Popover.Close
                    className="h-7 w-full gap-2 px-2 hover:bg-raised"
                    onClick={controls.reset}
                  >
                    {controls.resetLabel}
                    {!model && <Check size={13} />}
                  </Popover.Close>
                </div>
              )}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      )}
    </Popover.Root>
  );
}
