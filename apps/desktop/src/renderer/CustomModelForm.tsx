import { ModelId, type Provider } from "@hephaistos/contracts";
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
