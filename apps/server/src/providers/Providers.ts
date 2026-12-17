import { execFile, spawn } from "node:child_process";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import {
  type AgentModelSettings,
  availableModels,
  ModelId,
  ReasoningEffort,
  modelEffort,
  ProviderError,
  Provider,
  type TextModel,
  type ProviderInfo,
  type PlanLimit,
} from "@rofoundry/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { problem } from "../threads/Conversation.ts";
import { binary, environment, installedBinary } from "../agents/Binaries.ts";
import { RuntimeError } from "../toolchain/Runtime.ts";

export function agentCatalog(discover = info) {
  let settings: AgentModelSettings | undefined;
  const models = (provider: Provider) =>
    Effect.gen(function* () {
      if (!settings?.providers[provider].enabled) return [];
      const profile = yield* discover(provider, false);
      if (profile.status !== "connected") return [];
      const access = settings.providers[provider];
      return access.enabled ? availableModels(access, profile.models) : [];
    });
  return {
    models,
    get textModel() {
      return settings?.textModel;
    },
    get scriptModel() {
      return settings?.scriptModel;
    },
    resolveScriptModel: Effect.fn("Providers.resolveScriptModel")(function* (
      requested?: TextModel,
    ) {
      const choice = requested ?? settings?.scriptModel;
      if (!choice)
        return yield* problem("Choose a 3D model in the asset creator or Settings → Providers.");
      const available = yield* models(choice.provider);
      if (available.some((m) => m.id === choice.model)) return choice;
      const options = yield* Effect.forEach(Provider.literals, (provider) =>
        Effect.gen(function* () {
          const list = provider === choice.provider ? available : yield* models(provider);
          return list.map((m) => provider + "/" + m.id);
        }),
      );
      return yield* problem(
        `Unavailable 3D model ${choice.provider}/${choice.model}. Available models: ${options.flat().join(", ") || "none. Enable a provider and sign in under Settings → Providers."}`,
      );
    }),
    allows: (provider: Provider, model?: string) => {
      const access = settings?.providers[provider];
      return !!access?.enabled && (!model || !access.hidden.includes(model));
    },
    setAgentModels: (input: AgentModelSettings) =>
      Effect.sync(() => {
        settings = input;
      }),
  };
}

const execute = promisify(execFile);
const cwd = homedir();

const command = (provider: Provider, args: string[], timeout: number, failure: string) =>
  Effect.tryPromise({
    try: async (signal) => {
      await execute(await binary(provider, signal), args, {
        env: environment(provider),
        cwd,
        windowsHide: true,
        signal,
        timeout,
      });
    },
    catch: (cause) =>
      new ProviderError({ message: cause instanceof RuntimeError ? cause.message : failure }),
  });

export const install = (provider: Provider) =>
  command(provider, ["--version"], 25_000, "The provider CLI could not start. Try again.");

export const login = (provider: Provider) =>
  command(
    provider,
    provider === "codex" ? ["login"] : ["auth", "login"],
    300_000,
    "Sign-in did not finish. Retry or sign in with the provider CLI, then refresh.",
  );

export const logout = (provider: Provider) =>
  command(
    provider,
    provider === "codex" ? ["logout"] : ["auth", "logout"],
    30_000,
    "Could not sign out. Check the provider CLI and try again.",
  );

type Account = Omit<ProviderInfo, "runtimePath" | "version">;
const base = { models: [], limits: [], plan: "" };
const modelValid = Schema.is(ModelId);
const isEffort = Schema.is(ReasoningEffort);
function reasoningOptions(levels: readonly string[], preferred?: string) {
  const efforts = [...new Set(levels.filter(isEffort))];
  const defaultEffort = modelEffort({ efforts }, isEffort(preferred) ? preferred : undefined);
  return { efforts, defaultEffort };
}

async function claude(exe: string, limits: boolean, signal: AbortSignal): Promise<Account> {
  const auth = await execute(exe, ["auth", "status", "--json"], {
    cwd,
    env: environment("claude"),
    signal,
    windowsHide: true,
  }).catch((error: unknown) => {
    if (
      error instanceof Error &&
      "stdout" in error &&
      typeof error.stdout === "string" &&
      error.stdout
    )
      return { stdout: error.stdout };
    throw error;
  });
  const status = Schema.decodeSync(
    Schema.fromJsonString(Schema.Struct({ loggedIn: Schema.Boolean })),
  )(auth.stdout);
  if (!status.loggedIn) return { ...base, status: "signedOut" };
  const { query } = await import("@anthropic-ai/claude-agent-sdk");
  signal.throwIfAborted();
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener("abort", stop, { once: true });
  const pending = Promise.withResolvers<void>();
  const empty: AsyncIterable<SDKUserMessage> = {
    [Symbol.asyncIterator]: () => ({
      next: async () => {
        await pending.promise;
        return { done: true, value: undefined };
      },
    }),
  };
  const session = query({
    prompt: empty,
    options: {
      cwd,
      env: environment("claude"),
      abortController: controller,
      pathToClaudeCodeExecutable: exe,
      persistSession: false,
      settingSources: [],
      tools: [],
      strictMcpConfig: true,
      settings: { disableAllHooks: true, disableClaudeAiConnectors: true },
    },
  });
  try {
    const [account, models, usage] = await Promise.all([
      session.accountInfo(),
      session.supportedModels(),
      limits
        ? session
            .usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })
            .catch(() => null)
        : null,
    ]);
    const windows: PlanLimit[] = [];
    const rates = usage?.rate_limits;
    const add = (
      label: string,
      row: { utilization: number | null; resets_at: string | null } | undefined | null,
    ) => {
      if (row?.utilization == null) return;
      const reset = Date.parse(row.resets_at ?? "");
      windows.push({ label, used: row.utilization, reset: Number.isFinite(reset) ? reset : null });
    };
    add("5-hour", rates?.five_hour);
    add("Weekly", rates?.seven_day);
    add("Weekly · Opus", rates?.seven_day_opus);
    add("Weekly · Sonnet", rates?.seven_day_sonnet);
    for (const row of rates?.model_scoped ?? []) add("Weekly · " + row.display_name, row);
    const fallback = models.find((m) => m.value === "default")?.resolvedModel;
    return {
      status: "connected",
      account: account.email,
      plan: account.subscriptionType ?? "Claude Code",
      limits: windows,
      models: models
        .filter((m) => m.value !== "default" && modelValid(m.resolvedModel ?? m.value))
        .map((m) => {
          const { efforts, defaultEffort } = reasoningOptions(
            m.supportsEffort === false ? [] : (m.supportedEffortLevels ?? []),
          );
          const id = m.resolvedModel ?? m.value;
          return {
            id,
            name: m.displayName,
            default: id === fallback,
            fast: m.supportsFastMode === true,
            autoMode: m.supportsAutoMode === true,
            efforts,
            defaultEffort,
          };
        }),
    };
  } finally {
    signal.removeEventListener("abort", stop);
    pending.resolve();
    session.close();
  }
}

const codexAccount = Schema.Struct({
  account: Schema.NullOr(
    Schema.Struct({
      type: Schema.String,
      email: Schema.optional(Schema.NullOr(Schema.String)),
      planType: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  ),
});
const codexModels = Schema.Struct({
  nextCursor: Schema.optional(Schema.NullOr(Schema.String)),
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      displayName: Schema.String,
      supportedReasoningEfforts: Schema.optional(
        Schema.NullOr(Schema.Array(Schema.Struct({ reasoningEffort: Schema.String }))),
      ),
      defaultReasoningEffort: Schema.optional(Schema.NullOr(Schema.String)),
      additionalSpeedTiers: Schema.optional(Schema.Array(Schema.String)),
      isDefault: Schema.optional(Schema.Boolean),
    }),
  ),
});
export function codexPage(result: unknown) {
  const page = Schema.decodeUnknownOption(codexModels)(result);
  if (Option.isNone(page)) return undefined;
  const models: ProviderInfo["models"][number][] = [];
  for (const model of page.value.data) {
    if (!modelValid(model.id)) continue;
    models.push({
      id: model.id,
      name: model.displayName,
      default: model.isDefault === true,
      fast: model.additionalSpeedTiers?.includes("fast") ?? false,
      ...reasoningOptions(
        model.supportedReasoningEfforts?.map((item) => item.reasoningEffort) ?? [],
        model.defaultReasoningEffort ?? undefined,
      ),
    });
  }
  return { models, nextCursor: page.value.nextCursor };
}
const windowSchema = Schema.optional(
  Schema.NullOr(
    Schema.Struct({
      usedPercent: Schema.Finite,
      windowDurationMins: Schema.NullOr(Schema.Finite),
      resetsAt: Schema.NullOr(Schema.Finite),
    }),
  ),
);
const codexLimits = Schema.Struct({
  rateLimits: Schema.Struct({ primary: windowSchema, secondary: windowSchema }),
});
export function readLimits(data: unknown) {
  const result: PlanLimit[] = [];
  const parsed = Schema.decodeUnknownOption(codexLimits)(data);
  if (Option.isNone(parsed)) return result;
  for (const item of Object.values(parsed.value.rateLimits)) {
    if (!item) continue;
    const mins = item.windowDurationMins;
    const label =
      mins === 10080
        ? "Weekly"
        : !mins
          ? "Current window"
          : mins % 60 === 0
            ? mins / 60 + "-hour"
            : mins + " minutes";
    result.push({
      label,
      used: item.usedPercent,
      reset: item.resetsAt === null ? null : item.resetsAt * 1000,
    });
  }
  return result;
}

async function codex(exe: string, limits: boolean, signal: AbortSignal): Promise<Account> {
  const child = spawn(exe, ["app-server", "--stdio"], {
    cwd,
    env: environment("codex"),
    windowsHide: true,
    signal,
    stdio: ["pipe", "pipe", "ignore"],
  });
  const lines = createInterface({ input: child.stdout });
  const responses = new Map<number, unknown>();
  const models: ProviderInfo["models"][number][] = [];
  const send = (method: string, id?: number, params?: unknown) =>
    child.stdin.write(JSON.stringify({ method, id, params }) + "\n");
  child.on("error", () => lines.close());
  child.stdin.on("error", () => lines.close());
  try {
    send("initialize", 1, {
      clientInfo: { name: "rofoundry", title: "Rofoundry", version: "0.0.0" },
    });
    for await (const line of lines) {
      const message = Schema.decodeSync(
        Schema.fromJsonString(
          Schema.Struct({
            id: Schema.optional(Schema.Unknown),
            result: Schema.optional(Schema.Unknown),
          }),
        ),
      )(line);
      if (typeof message.id !== "number") continue;
      if (message.id === 1) {
        send("initialized");
        send("account/read", 2, { refreshToken: false });
        send("model/list", 3, {});
        if (limits) send("account/rateLimits/read", 4, {});
        continue;
      }
      if (message.id === 3) {
        const page = codexPage(message.result);
        if (page) models.push(...page.models);
        if (page?.nextCursor) {
          send("model/list", 3, { cursor: page.nextCursor });
          continue;
        }
      }
      responses.set(message.id, message.result);
      if (responses.size === (limits ? 3 : 2)) break;
    }
    const { account } = Schema.decodeUnknownSync(codexAccount)(responses.get(2));
    const plan = account?.planType;
    return {
      status: account ? "connected" : "signedOut",
      account: account?.email ?? undefined,
      plan:
        account?.type === "chatgpt"
          ? "ChatGPT" +
            (plan
              ? " " +
                (plan === "prolite" ? "Pro Lite" : plan.charAt(0).toUpperCase() + plan.slice(1))
              : "")
          : account
            ? "API key"
            : "",
      limits: readLimits(responses.get(4)),
      models,
    };
  } finally {
    lines.close();
    child.stdout.destroy();
    child.stdin.end();
    child.kill();
  }
}

export const info = (provider: Provider, limits: boolean) =>
  Effect.promise(async (fiber): Promise<ProviderInfo> => {
    const signal = AbortSignal.any([fiber, AbortSignal.timeout(25000)]);
    const unavailable = { ...base, status: "unavailable" as const, version: "" };
    let runtimePath = "";
    try {
      runtimePath = (await installedBinary(provider, signal)) ?? "";
      if (!runtimePath) return { ...unavailable, status: "notInstalled", runtimePath };
      const [binaryInfo, account] = await Promise.allSettled([
        execute(runtimePath, ["--version"], {
          signal,
          env: environment(provider),
          cwd,
          windowsHide: true,
        }),
        (provider === "codex" ? codex : claude)(runtimePath, limits, signal),
      ]);
      if (binaryInfo.status === "rejected") return { ...unavailable, runtimePath };
      const profile = account.status === "fulfilled" ? account.value : unavailable;
      const smoke = process.env.ROFOUNDRY_SMOKE_CREATE;
      const fixture = "smoke-" + provider;
      return {
        ...profile,
        ...((smoke === "1" || smoke === "reopen") &&
          process.env.ROFOUNDRY_SMOKE_DIR && {
            models: [
              {
                id: fixture,
                name: fixture,
                ...reasoningOptions(
                  provider === "codex"
                    ? ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"]
                    : ["low", "medium", "high"],
                ),
              },
            ],
          }),
        version: binaryInfo.value.stdout.match(/\d+\.\d+\.\d+/)?.[0] ?? "",
        runtimePath,
      };
    } catch {
      return { ...unavailable, runtimePath };
    }
  });
