import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { BridgeMethod } from "../shared/channels.ts";
import { type Result, Results } from "../shared/contract.ts";

export class HubError extends Schema.TaggedError<HubError>()("HubError", {
  method: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `The hub could not answer ${this.method}.`;
  }
}

/** Calls the main process and checks the answer against the contract. */
const call = <S extends Schema.Codec<unknown, unknown>>(method: BridgeMethod, result: S) =>
  Effect.tryPromise({
    try: () => window.hephaistos[method](),
    catch: (cause) => new HubError({ method, cause }),
  }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(result)),
    Effect.mapError((cause) =>
      cause instanceof HubError ? cause : new HubError({ method, cause }),
    ),
    Effect.withSpan(`Hub.${method}`),
  );

export const Hub = {
  appInfo: call("appInfo", Results.appInfo),
  listProjects: call("listProjects", Results.listProjects),
} satisfies { readonly [Method in BridgeMethod]: Effect.Effect<Result<Method>, HubError> };
