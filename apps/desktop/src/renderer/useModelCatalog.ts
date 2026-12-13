import { useAtomValue } from "@effect/atom-react";
import type { Provider, ProviderInfo } from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { visibleModels } from "./modelPreferences.ts";
import { usePreferences, useProviderAtom } from "./providers.ts";

const noProfile = Atom.make(AsyncResult.initial<ProviderInfo>());

export function useModelCatalog(id: Provider, active: boolean) {
  const pref = usePreferences()[id];
  const source = useProviderAtom(id, false);
  const profile = useAtomValue(active && pref.enabled ? source : noProfile);
  const models = AsyncResult.isSuccess(profile) ? profile.value.models : [];
  const preference = models.length ? { ...pref, models } : pref;
  return { preference, models: visibleModels(preference) };
}
