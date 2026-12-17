import { useMessages } from "./i18n/runtime.ts";
import { ModelId, type Provider } from "@rofoundry/contracts";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { allModels, visibility, type Preference } from "./modelPreferences.ts";
import { change } from "./providers.ts";

function focusModelInput(node: HTMLInputElement | null) {
  node?.focus();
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
  const t = useMessages().models;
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
          setError(t.invalidModel);
          return;
        }
        if (allModels(pref).some((m) => m.id === key)) {
          setError(t.duplicateModel);
          return;
        }
        change(id, { ...visibility(pref, [key], true), custom: [...pref.custom, key] });
        onAdd(key);
      }}
    >
      <input
        ref={focusModelInput}
        className="h-8 min-w-32 px-2 text-[13px]"
        placeholder={t.modelId}
        aria-label={t.modelId}
        value={custom}
        onChange={(e) => {
          setCustom(e.target.value);
          setError("");
        }}
      />
      <button className="secondary" aria-label={t.addModel} disabled={!custom.trim()}>
        {t.add}
      </button>
      <button type="button" className="toolbar" onClick={onCancel}>
        {t.cancel}
      </button>
      {error && (
        <p role="alert" className="w-full text-xs text-danger">
          {error}
        </p>
      )}
    </form>
  );
}
