import { useMessages } from "./i18n/runtime.ts";
import type { Provider } from "@rofoundry/contracts";
import { CustomModelForm } from "./CustomModelForm.tsx";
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
import { ModelSetting } from "./ModelSetting.tsx";

export function ProviderModels({
  id,
  pref,
  filterRef,
}: {
  id: Provider;
  pref: Preference;
  filterRef: React.Ref<HTMLInputElement>;
}) {
  const t = useMessages().models;
  const [filter, setFilter] = useState("");
  const [adding, setAdding] = useState(false);

  const [hiddenGroup, setHiddenGroup] = useState(pref.hidden);
  const models = allModels(pref);
  const visible = models.filter((m) => !pref.hidden.includes(m.id));
  const query = filter.trim().toLowerCase();
  const groups = modelGroups(models, hiddenGroup, pref.favorites, t);
  const matches = (m: { name: string; id: string }) =>
    (m.name + " " + m.id).toLowerCase().includes(query);
  const patch = (update: Partial<Preference>) => change(id, update);
  return (
    <section className="px-4 pt-5 pb-4">
      <h3 className="text-base">{t.models}</h3>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <input
          ref={filterRef}
          type="search"
          aria-label={t.filter}
          placeholder={t.filter}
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
            {visible.length ? t.disableAll : t.enableAll}
          </button>
        )}
        {models.length > visible.length && (
          <span className="text-muted">{t.hidden(models.length - visible.length)}</span>
        )}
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
          {t.addCustom}
        </button>
      )}
      <div className="mt-2">
        {!models.some(matches) && (
          <p className="py-3 text-xs text-muted">{query ? t.emptyFilter : t.emptyProvider}</p>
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
                      aria-label={t.favorite(key)}
                      title={starred ? t.removeFavorite : t.addFavorite}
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
                    <span className="text-[11px] text-muted/80">{model.fast && t.fastBadge}</span>
                    <div className="flex items-center justify-end gap-0.5">
                      {pref.custom.includes(key) && (
                        <button
                          aria-label={t.removeModel(key)}
                          title={t.removeCustom}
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
                            title={t.moveUp}
                            aria-label={t.moveModelUp(key)}
                            disabled={!!query || !index}
                            onClick={() => patch(moveModel(models, rows, index, -1))}
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            className="icon size-5"
                            title={t.moveDown}
                            aria-label={t.moveModelDown(key)}
                            disabled={!!query || index === rows.length - 1}
                            onClick={() => patch(moveModel(models, rows, index, 1))}
                          >
                            <ArrowDown size={13} />
                          </button>
                        </>
                      )}
                    </div>
                    <Toggle
                      label={t.enable(key)}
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
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
        <strong>{t.defaultModel}</strong>
        <ModelSetting
          scope={id}
          value={
            visible.some((m) => m.id === pref.preferred)
              ? {
                  provider: id,
                  model: pref.preferred,
                  ...(pref.preferredEffort && { effort: pref.preferredEffort }),
                }
              : undefined
          }
          onChange={(choice) =>
            patch({ preferred: choice?.model ?? "", preferredEffort: choice?.effort })
          }
        />
      </div>
    </section>
  );
}
