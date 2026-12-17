import * as Schema from "effect/Schema";
import { Rpc } from "effect/rpc";

export const Provider = Schema.Literals(["codex", "claude"]);
export type Provider = typeof Provider.Type;
export const ModelId = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._:/+[\]-]{0,127}$/),
);
export const ReasoningEffort = Schema.Literals([
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "persistent",
]);
export type ReasoningEffort = typeof ReasoningEffort.Type;
export const TextModel = Schema.Struct({
  provider: Provider,
  model: ModelId,
  effort: Schema.optionalKey(ReasoningEffort),
});
export type TextModel = typeof TextModel.Type;
export const Model = Schema.Struct({
  id: ModelId,
  name: Schema.String,
  fast: Schema.optional(Schema.Boolean),
  autoMode: Schema.optional(Schema.Boolean),
  efforts: Schema.optional(Schema.Array(ReasoningEffort)),
  defaultEffort: Schema.optional(ReasoningEffort),
  default: Schema.optional(Schema.Boolean),
});
export type Model = typeof Model.Type;
export function modelEffort(
  model: Pick<Model, "efforts" | "defaultEffort"> | undefined,
  requested?: ReasoningEffort,
) {
  const levels = model?.efforts;
  if (!levels?.length) return undefined;
  if (requested && levels.includes(requested)) return requested;
  if (model?.defaultEffort && levels.includes(model.defaultEffort)) return model.defaultEffort;
  return levels.includes("medium") ? "medium" : levels[0];
}

export const ModelAccess = Schema.Struct({
  enabled: Schema.Boolean,
  hidden: Schema.Array(ModelId),
  custom: Schema.Array(ModelId),
});
export const AgentModels = Schema.Record(Provider, ModelAccess);
export type AgentModels = typeof AgentModels.Type;
export const AgentModelSettings = Schema.Struct({
  providers: AgentModels,
  textModel: Schema.optional(TextModel),
  scriptModel: Schema.optional(TextModel),
  continueAfterRestart: Schema.optional(Schema.Boolean),
});
export type AgentModelSettings = typeof AgentModelSettings.Type;

export function availableModels(access: typeof ModelAccess.Type, discovered: readonly Model[]) {
  const models = new Map<string, Model>();
  for (const id of access.custom) models.set(id, { id, name: id });
  for (const model of discovered) models.set(model.id, model);
  return [...models.values()].filter((m) => !access.hidden.includes(m.id));
}
export const PlanLimit = Schema.Struct({
  label: Schema.String,
  used: Schema.Finite,
  reset: Schema.NullOr(Schema.Finite),
});
export type PlanLimit = typeof PlanLimit.Type;

export const ProviderInfo = Schema.Struct({
  status: Schema.Literals(["connected", "signedOut", "notInstalled", "unavailable"]),
  version: Schema.String,
  plan: Schema.String,
  account: Schema.optional(Schema.String),
  runtimePath: Schema.String,
  models: Schema.Array(Model),
  limits: Schema.Array(PlanLimit),
});
export type ProviderInfo = typeof ProviderInfo.Type;

export const UsageRow = Schema.Struct({
  hour: Schema.Int,
  session: Schema.Int,
  model: Schema.String,
  input: Schema.Finite,
  cached: Schema.Finite,
  written: Schema.Finite,
  output: Schema.Finite,
  cost: Schema.NullOr(
    Schema.Struct({
      input: Schema.Finite,
      cached: Schema.Finite,
      written: Schema.Finite,
      output: Schema.Finite,
    }),
  ),
});
export type UsageRow = typeof UsageRow.Type;

export class ProviderError extends Schema.TaggedError<ProviderError>()("ProviderError", {
  message: Schema.String,
}) {}
export const providerCalls = [
  Rpc.make("setAgentModels", { payload: AgentModelSettings }),
  Rpc.make("providerInfo", {
    payload: { provider: Provider, limits: Schema.Boolean },
    success: ProviderInfo,
  }),
  Rpc.make("providerInstall", { payload: { provider: Provider }, error: ProviderError }),
  Rpc.make("providerLogin", { payload: { provider: Provider }, error: ProviderError }),
  Rpc.make("providerLogout", { payload: { provider: Provider }, error: ProviderError }),
  Rpc.make("providerUsage", {
    payload: { provider: Provider, days: Schema.Literals([1, 7, 30, 90]) },
    success: Schema.Struct({ rows: Schema.Array(UsageRow), skipped: Schema.Int }),
    error: ProviderError,
  }),
] as const;
