import {
  main,
  compatibility,
  customDomain,
  migrations,
  telemetryRateLimit,
  testTurnstile,
} from "./runtime.ts";
import { declareMonitors } from "./src/monitoring.ts";
import * as Axiom from "@alchemy.run/axiom";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import { Config, ConfigProvider, Effect, Layer, Redacted, Schema } from "effect";

export const invalidStage = new Config.ConfigError(
  new ConfigProvider.SourceError({
    message: "ALCHEMY_STAGE must be staging, prod or a personal dev_ stage",
  }),
);
export const deployed = (stage: string) => stage === "staging" || stage === "prod";
const secret = (key: string) => Config.schema(Schema.Redacted(Schema.NonEmptyString), key);

const traceBindings = Effect.fnUntraced(function* (stage: string) {
  if (!deployed(stage)) {
    const url = yield* Config.String("AXIOM_TRACES_URL").pipe(Config.withDefault(""));
    if (!url) return {};
    return {
      AXIOM_TRACES_URL: url,
      AXIOM_TRACES_DATASET: yield* Config.NonEmptyString("AXIOM_TRACES_DATASET"),
      AXIOM_INGEST_TOKEN: yield* secret("AXIOM_INGEST_TOKEN"),
    };
  }

  const traces = yield* Axiom.Dataset("Traces", {
    name: `rofoundry-traces-${stage}`,
    kind: "otel:traces:v1",
    retentionDays: stage === "prod" ? 30 : 7,
    useRetentionPeriod: true,
  });
  yield* declareMonitors(stage, traces.name);
  const ingest = yield* Axiom.ApiToken("TraceIngest", {
    name: `rofoundry-trace-ingest-${stage}`,
    datasetCapabilities: Output.map(traces.name, (dataset) => ({
      [dataset]: { ingest: ["create" as const] },
    })),
  });
  return {
    AXIOM_TRACES_URL: traces.otelTracesEndpoint,
    AXIOM_TRACES_DATASET: traces.name,
    AXIOM_INGEST_TOKEN: ingest.token,
  };
});

export default Alchemy.Stack(
  "Rofoundry",
  {
    providers: Layer.merge(Cloudflare.providers(), Axiom.providers()),
    state: Layer.unwrap(
      Effect.map(Alchemy.Stage, (stage) =>
        deployed(stage) ? Cloudflare.state() : Alchemy.inMemoryState(),
      ),
    ),
  },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    if (!deployed(stage) && !stage.startsWith("dev_")) return yield* Effect.fail(invalidStage);
    const env = {
      BETTER_AUTH_SECRET: yield* secret("BETTER_AUTH_SECRET"),
      SITE_URL: yield* Config.NonEmptyString("SITE_URL"),
      BASE_URL: yield* Config.NonEmptyString("BASE_URL"),
      EMAIL_FROM: yield* Config.NonEmptyString("EMAIL_FROM"),
    };
    const provider = yield* Config.schema(
      Schema.Literals(["cloudflare", "resend"]),
      "EMAIL_PROVIDER",
    );
    const email =
      provider === "resend"
        ? { RESEND_API_KEY: yield* secret("RESEND_API_KEY") }
        : { EMAIL: yield* Cloudflare.Email.SendEmail("EMAIL") };
    const DB = yield* Cloudflare.D1.Database("Auth", {
      name: `rofoundry-auth-${stage}`,
      migrations,
    });
    const domain = deployed(stage) ? customDomain(env.BASE_URL) : undefined;
    const widget = deployed(stage)
      ? yield* Cloudflare.Turnstile.Widget("Accounts", {
          mode: "managed",
          domains: [new URL(env.SITE_URL).hostname],
        })
      : { sitekey: testTurnstile.sitekey, secret: Redacted.make(testTurnstile.secret) };
    const worker = yield* Cloudflare.Worker("Cloud", {
      name: `rofoundry-cloud-${stage}`,
      main,
      compatibility,
      ...(domain ? { domain } : {}),
      dev: { host: "127.0.0.1", port: 0 },
      observability: {
        enabled: true,
        logs: { enabled: true, invocationLogs: false, headSamplingRate: 0.01 },
      },
      env: {
        ...env,
        ...email,
        TURNSTILE_SITE_KEY: widget.sitekey,
        TURNSTILE_SECRET_KEY: widget.secret,
        ...(yield* traceBindings(stage)),
        EMAIL_PROVIDER: provider,
        DB,
        TELEMETRY_RATE_LIMIT: Cloudflare.RateLimit("TELEMETRY_RATE_LIMIT", telemetryRateLimit),
      },
    });
    return { url: worker.url };
  }),
);
