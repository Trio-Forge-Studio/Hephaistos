import { ModelId, type Provider } from "@hephaistos/contracts";
import * as Schema from "effect/Schema";
import { ArrowDown, ArrowUp, Plus, Star, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  allModels,
  modelGroups,
  moveModel,
  removeCustom,
  toggleFavorite,
  visibility,
  type Preference,
} from "./modelPreferences.ts";
import { change } from "./providers.ts";
import { Toggle } from "./ProviderControls.tsx";
import { Select } from "./ui/select.tsx";

function focusModelInput(node: HTMLInputElement | null) {
  node?.focus();
}

export function ProviderModels({
  id,
  pref,
  filterRef,
}: {
  id: Provider;
  pref: Preference;
  filterRef: React.Ref<HTMLInputElement>;
}) {
  const [filter, setFilter] = useState("");
  const [adding, setAdding] = useState(false);

  // Individual switches update the picker immediately without moving the row under the pointer.
  const [hiddenGroup, setHiddenGroup] = useState(pref.hidden);
  const models = allModels(pref);
  const visible = models.filter((m) => !pref.hidden.includes(m.id));
  const query = filter.trim().toLowerCase();
  const groups = modelGroups(models, hiddenGroup, pref.favorites);
  const matches = (m: { name: string; id: string }) =>
    (m.name + " " + m.id).toLowerCase().includes(query);
  const patch = (update: Partial<Preference>) => change(id, update);
  return (
    <section className="px-4 pt-5 pb-4">
      <h3 className="text-base">Models</h3>
      <p className="mt-2 text-xs leading-5 text-muted">
        Favorites appear first. Changes apply to all projects on this device.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <input
          ref={filterRef}
          type="search"
          aria-label="Filter models"
          placeholder="Filter models"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          className="h-7 max-w-56 min-w-28 px-2 py-1 text-[13px]"
        />
        {models.length > 0 && (
          <button
            className="ml-auto px-1 text-muted hover:text-ink"
            onClick={() => {
              const next = visibility(
                pref,
                models.map((m) => m.id),
                !visible.length,
              );
              setHiddenGroup(next.hidden);
              patch(next);
            }}
          >
            {visible.length ? "Disable all" : "Enable all"}
          </button>
        )}
        <span className="text-muted">
          {models.length} {models.length === 1 ? "model" : "models"} ·{" "}
          {models.length - visible.length} hidden
        </span>
      </div>
      {adding ? (
        <CustomModelForm
          pref={pref}
          onAdd={(key) => {
            setHiddenGroup((ids) => ids.filter((modelId) => modelId !== key));
            setFilter("");
            setAdding(false);
          }}
          id={id}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <button
          className="mt-2 ml-auto flex items-center gap-1 py-1 text-xs text-muted hover:text-ink"
          onClick={() => setAdding(true)}
        >
          <Plus size={13} />
          Add custom model
        </button>
      )}
      <div className="mt-2">
        {!models.some(matches) && (
          <p className="py-3 text-xs text-muted">
            {query ? "No matching models." : "No models reported yet."}
          </p>
        )}
        {groups.map((group) => {
          const rows = group.rows.filter(matches);
          if (!rows.length) return null;
          return (
            <div key={group.label} className="model-group">
              {group.label && (
                <h4 className="flex h-7 items-center text-xs text-muted">{group.label}</h4>
              )}
              {rows.map((model, index) => {
                const key = model.id;
                const starred = pref.favorites?.includes(key) ?? false;
                const hidden = pref.hidden.includes(key);
                return (
                  <div key={key} className="model-row" data-hidden={hidden}>
                    <button
                      aria-pressed={starred}
                      aria-label={"Favorite " + key}
                      title={starred ? "Remove favorite" : "Add to favorites"}
                      className="icon size-5 aria-pressed:text-ember"
                      onClick={() => {
                        setHiddenGroup((ids) => ids.filter((modelId) => modelId !== key));
                        patch(toggleFavorite(pref, key));
                      }}
                    >
                      <Star size={13} fill={starred ? "currentColor" : "none"} />
                    </button>
                    <div
                      className="flex min-w-0 items-baseline gap-2"
                      title={model.name + " · " + key}
                    >
                      <span className="truncate text-[13px] font-semibold">{model.name}</span>
                      {model.name !== key && (
                        <span className="min-w-0 truncate font-mono text-[11px] text-muted/70">
                          {key}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-muted/80">{model.fast && "Fast mode"}</span>
                    <div className="flex items-center justify-end gap-0.5">
                      {pref.custom.includes(key) && (
                        <button
                          aria-label={"Remove " + key}
                          title="Remove custom model"
                          className="icon size-5 hover:text-danger"
                          onClick={() => patch(removeCustom(pref, key))}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                      {!hidden && (
                        <>
                          <button
                            className="icon size-5"
                            title="Move up"
                            aria-label={"Move " + key + " up"}
                            disabled={!!query || !index}
                            onClick={() => patch(moveModel(models, rows, index, -1))}
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            className="icon size-5"
                            title="Move down"
                            aria-label={"Move " + key + " down"}
                            disabled={!!query || index === rows.length - 1}
                            onClick={() => patch(moveModel(models, rows, index, 1))}
                          >
                            <ArrowDown size={13} />
                          </button>
                        </>
                      )}
                    </div>
                    <Toggle
                      label={"Enable " + key}
                      checked={!hidden}
                      set={(on) => patch(visibility(pref, [key], on))}
                    />
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      {id === "claude" && (
        <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-4">
          <strong>Default model</strong>
          <Select
            label="Default model"
            value={visible.some((m) => m.id === pref.preferred) ? pref.preferred : ""}
            onValueChange={(preferred) => patch({ preferred })}
            items={[
              { value: "", label: "Provider default" },
              ...visible.map((m) => ({ value: m.id, label: m.name })),
            ]}
          />
        </div>
      )}
    </section>
  );
}

export function CustomModelForm({
  pref,
  id,
  onAdd,
  onCancel,
}: {
  pref: Preference;
  id: Provider;
  onAdd: (key: string) => void;
  onCancel: () => void;
}) {
  const [custom, setCustom] = useState("");
  const [error, setError] = useState("");
  return (
    <form
      className="mt-2 flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        const key = custom.trim();
        if (!Schema.is(ModelId)(key)) {
          setError("Enter a valid model ID without spaces.");
          return;
        }
        if (allModels(pref).some((m) => m.id === key)) {
          setError("This model is already listed.");
          return;
        }
        change(id, { ...visibility(pref, [key], true), custom: [...pref.custom, key] });
        onAdd(key);
      }}
    >
      <input
        ref={focusModelInput}
        className="h-8 min-w-32 px-2 text-[13px]"
        placeholder="Model ID"
        aria-label="Model ID"
        value={custom}
        onChange={(e) => {
          setCustom(e.target.value);
          setError("");
        }}
      />
      <button className="secondary" aria-label="Add model" disabled={!custom.trim()}>
        Add
      </button>
      <button type="button" className="toolbar" onClick={onCancel}>
        Cancel
      </button>
      {error && (
        <p role="alert" className="w-full text-xs text-danger">
          {error}
        </p>
      )}
    </form>
  );
}
