import { useMessages } from "./i18n/runtime.ts";
import { useAtom } from "@effect/atom-react";
import { ProviderError, type Provider } from "@rofoundry/contracts";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { Download, LoaderCircle } from "lucide-react";
import { installProviderAtom, names } from "./providers.ts";

export function InstallProvider({ provider }: { provider: Provider }) {
  const t = useMessages().models;
  const [result, install] = useAtom(installProviderAtom(provider));
  const error =
    AsyncResult.isFailure(result) && !Cause.hasInterruptsOnly(result.cause)
      ? Cause.squash(result.cause)
      : undefined;
  return (
    <div className="flex min-w-0 flex-col items-center gap-1">
      {result.waiting ? (
        <div className="flex items-center gap-2 text-sm text-muted">
          <LoaderCircle className="animate-spin" size={14} />
          <span role="status">{t.installing}</span>
          <button type="button" className="toolbar" onClick={() => install(Atom.Interrupt)}>
            {t.cancel}
          </button>
        </div>
      ) : (
        <button type="button" className="secondary" onClick={() => install(undefined)}>
          <Download size={14} />
          {t.install(names[provider])}
        </button>
      )}
      {!result.waiting && error !== undefined && (
        <p role="alert" className="text-xs text-danger">
          {error instanceof ProviderError ? error.message : t.installError}
        </p>
      )}
    </div>
  );
}
