import {
  main,
  compatibility,
  customDomain,
  migrations,
  stripeEvents,
  stripeWebhookPath,
  telemetryRateLimit,
  testTurnstile,
} from "./runtime.ts";
import { declareMonitors } from "./src/monitoring.ts";
import * as Axiom from "@alchemy.run/axiom";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Stripe from "@alchemy.run/stripe";
import { lifetimePrice } from "@rofoundry/contracts/cloud";
import { downloadsBucket, downloadsHost } from "@rofoundry/contracts/release";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import { Config, ConfigProvider, Effect, Layer, Redacted, Schema } from "effect";
import StripeApi from "stripe";

export const invalidStage = new Config.ConfigError(
  new ConfigProvider.SourceError({
    message:
      "ALCHEMY_STAGE must be staging, prod, a pull request's pr-<number> or a personal dev_ stage",
  }),
);
export const deployed = (stage: string) => stage === "staging" || stage === "prod";
// A pull request preview lives in the staging account with its own database, and is destroyed with the pull request.
export const preview = (stage: string) => /^pr-[1-9]\d*$/.test(stage);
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

// The license for sale, and the endpoint that tells the Worker about its payments.
export const stripeCatalog = Effect.fnUntraced(function* (baseUrl: string) {
  const product = yield* Stripe.Product("LifetimeProduct", {
    name: "Rofoundry lifetime license",
    taxCode: "txcd_10202000",
  });
  const price = yield* Stripe.Price("LifetimePrice", {
    product,
    currency: "eur",
    unitAmount: lifetimePrice.eur,
    taxBehavior: "inclusive",
    currencyOptions: { usd: { unitAmount: lifetimePrice.usd, taxBehavior: "inclusive" } },
  });
  const webhook = yield* Stripe.WebhookEndpoint("Billing", {
    url: new URL(stripeWebhookPath, baseUrl).href,
    enabledEvents: stripeEvents,
    apiVersion: StripeApi.API_VERSION,
  });
  return {
    // Stripe returns the signing secret only on create, and Alchemy keeps it in the stage state.
    STRIPE_WEBHOOK_SECRET: Output.map(webhook.secret, (value) => value ?? Redacted.make("")),
    STRIPE_PRICE_ID: price.id,
  };
});

// Without STRIPE_API_KEY a stage declares no catalog, and the Worker sells nothing.
const billingBindings = Effect.fnUntraced(function* (stage: string, baseUrl: string) {
  const key = yield* Config.Redacted("STRIPE_API_KEY").pipe(Config.withDefault(undefined));
  if (!deployed(stage) || !key || !Redacted.value(key)) return {};
  return { STRIPE_SECRET_KEY: key, ...(yield* stripeCatalog(baseUrl)) };
});

export default Alchemy.Stack(
  "Rofoundry",
  {
    providers: Layer.merge(
      Layer.merge(Cloudflare.providers(), Axiom.providers()),
      Stripe.providers(),
    ),
    state: Layer.unwrap(
      Effect.map(Alchemy.Stage, (stage) =>
        deployed(stage) || preview(stage) ? Cloudflare.state() : Alchemy.inMemoryState(),
      ),
    ),
  },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    if (!deployed(stage) && !preview(stage) && !stage.startsWith("dev_"))
      return yield* Effect.fail(invalidStage);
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
    // The release workflow writes installers and update feeds here, and every build reads them
    // on the downloads host. The bucket outlives the stack so installed builds keep updating.
    if (stage === "prod") {
      yield* Cloudflare.R2.Bucket("Downloads", {
        name: downloadsBucket(stage),
        domains: [{ name: downloadsHost, minTLS: "1.2" }],
      }).pipe(RemovalPolicy.retain());
    }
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
        ...(yield* billingBindings(stage, env.BASE_URL)),
        EMAIL_PROVIDER: provider,
        DB,
        TELEMETRY_RATE_LIMIT: Cloudflare.RateLimit("TELEMETRY_RATE_LIMIT", telemetryRateLimit),
      },
    });
    return { url: worker.url };
  }),
);
