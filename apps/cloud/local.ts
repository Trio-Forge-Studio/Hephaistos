import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { main, compatibility, migrations, telemetryRateLimit, testTurnstile } from "./runtime.ts";
import { makeD1MigrationExecutor } from "@alchemy.run/cloudflare/D1/ApplyMigrations";
import {
  getCompatibility,
  getToolingCompatibility,
} from "@alchemy.run/cloudflare/Workers/Compatibility";
import {
  WorkerBundle,
  workerBundleOptions,
} from "@alchemy.run/cloudflare/Workers/Sources/Rolldown";
import {
  MigrationError,
  normalizeMigrationsInput,
  runMigrations,
} from "@alchemy.run/sql/Migrations";
import { splitSqliteStatements } from "@alchemy.run/sql/SqlFile";
import { PlatformServices } from "alchemy/Util/PlatformServices";
import { Effect, Schema } from "effect";
import { fetch as outboundFetch, Miniflare, type Request, Response } from "miniflare";
import type { TraceEnv } from "./src/observability.ts";

const Mail = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  subject: Schema.String,
  text: Schema.String,
  html: Schema.String,
});

// Stands in for the send_email binding and hands each message to Node.
const mailbox = `import { WorkerEntrypoint } from "cloudflare:workers";
export class Mailbox extends WorkerEntrypoint {
  async send(message) {
    const response = await fetch("http://mailbox", { method: "POST", body: JSON.stringify(message) });
    if (!response.ok) throw new Error("Local email delivery failed");
    return { messageId: crypto.randomUUID() };
  }
}
export default { fetch: () => new Response(null, { status: 404 }) };`;

export async function localPort() {
  await using socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const address = socket.address();
  if (!address || typeof address === "string") throw new Error("Missing local port");
  return address.port;
}

export const localSite = "http://127.0.0.1:5173";

// Stands in for api.stripe.com, so a test can sell without a Stripe account.
export interface LocalStripe {
  api: (request: Request) => Response | Promise<Response>;
  webhookSecret: string;
  priceId: string;
}

export async function startLocal(
  secret: string,
  from: string,
  deliver: (mail: typeof Mail.Type) => void | Promise<void>,
  provider: "cloudflare" | "resend" = "cloudflare",
  traces: TraceEnv = {},
  site = localSite,
  stripe?: LocalStripe,
) {
  const key = crypto.randomUUID();
  const outboundService = {
    type: "fetcher" as const,
    handler: async (request: Request) => {
      if (request.url === "https://challenges.cloudflare.com/turnstile/v0/siteverify")
        return outboundFetch(request);
      if (stripe && new URL(request.url).hostname === "api.stripe.com") return stripe.api(request);
      try {
        if (provider === "resend") {
          assert.equal(request.url, "https://api.resend.com/emails");
          assert.equal(request.headers.get("authorization"), "Bearer " + key);
        }
        await deliver(Schema.decodeUnknownSync(Mail)(await request.json()));
        return new Response(null, { status: 204 });
      } catch {
        return new Response(null, { status: 502 });
      }
    },
  };
  const props = { main: resolve(import.meta.dirname, main), compatibility, isExternal: true };
  const runtime = getCompatibility(props);
  const { files } = await Effect.runPromise(
    Effect.gen(function* () {
      const bundler = yield* WorkerBundle;
      return yield* bundler.build(
        workerBundleOptions({
          id: "Cloud",
          props,
          compatibility: getToolingCompatibility(runtime, props.main),
          stack: { name: "Rofoundry", stage: "dev_local" },
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(PlatformServices)),
  );
  const modules = Object.fromEntries(
    files
      .filter((file) => !file.path.endsWith(".map"))
      .map(({ path, content }) => [
        path,
        {
          type: "esm" as const,
          contents: typeof content === "string" ? content : new TextDecoder().decode(content),
        },
      ]),
  );
  const host = "127.0.0.1";
  const port = await localPort();
  const worker = new Miniflare({
    host,
    port,
    workers: [
      {
        dev: provider === "resend" || stripe ? { outboundService } : {},
        config: {
          name: "cloud",
          compatibilityDate: runtime.date,
          compatibilityFlags: runtime.flags,
          manifest: {
            mainModule: files[0].path,
            modules,
          },
          env: {
            ...Object.fromEntries(
              Object.entries(traces).map(([name, value]) => [
                name,
                { type: "text" as const, value },
              ]),
            ),
            BETTER_AUTH_SECRET: { type: "text", value: secret },
            SITE_URL: { type: "text", value: site },
            TURNSTILE_SITE_KEY: { type: "text", value: testTurnstile.sitekey },
            TURNSTILE_SECRET_KEY: { type: "text", value: testTurnstile.secret },
            BASE_URL: { type: "text", value: `http://${host}:${port}` },
            EMAIL_FROM: { type: "text", value: from },
            EMAIL_PROVIDER: { type: "text", value: provider },
            ...(provider === "resend"
              ? { RESEND_API_KEY: { type: "text" as const, value: key } }
              : {
                  EMAIL: { type: "worker" as const, worker: "mailbox", exportName: "Mailbox" },
                }),
            ...(stripe
              ? {
                  STRIPE_SECRET_KEY: { type: "text" as const, value: "sk_test_local" },
                  STRIPE_WEBHOOK_SECRET: { type: "text" as const, value: stripe.webhookSecret },
                  STRIPE_PRICE_ID: { type: "text" as const, value: stripe.priceId },
                }
              : {}),
            DB: { type: "d1", id: "auth" },
            TELEMETRY_RATE_LIMIT: {
              type: "rate-limit",
              namespace: telemetryRateLimit.namespaceId,
              simple: telemetryRateLimit.simple,
            },
          },
        },
      },
      {
        dev: { outboundService },
        config: {
          name: "mailbox",
          compatibilityDate: runtime.date,
          manifest: {
            mainModule: "mailbox.js",
            modules: { "mailbox.js": { type: "esm", contents: mailbox } },
          },
        },
      },
    ],
  });
  try {
    const db = await worker.getD1Database("DB");
    const executor = makeD1MigrationExecutor((sql) =>
      Effect.tryPromise({
        try: async () => ({
          result: await db.batch(
            splitSqliteStatements(sql).map((statement) => db.prepare(statement)),
          ),
        }),
        catch: (cause) => new MigrationError({ message: "Local D1 query failed", cause }),
      }),
    );
    await Effect.runPromise(
      runMigrations({
        input: normalizeMigrationsInput(resolve(import.meta.dirname, migrations)),
        stamped: {},
        withExecutor: (apply) => apply(executor),
      }).pipe(Effect.provide(PlatformServices)),
    );
    return worker;
  } catch (error) {
    await worker.dispose();
    throw error;
  }
}

if (import.meta.main) {
  const worker = await startLocal(
    process.env.BETTER_AUTH_SECRET || crypto.randomUUID(),
    process.env.EMAIL_FROM || "local@example.com",
    ({ text }) => console.log(text),
    "cloudflare",
    process.env.AXIOM_TRACES_URL
      ? {
          AXIOM_TRACES_URL: process.env.AXIOM_TRACES_URL,
          AXIOM_TRACES_DATASET: process.env.AXIOM_TRACES_DATASET ?? "",
          AXIOM_INGEST_TOKEN: process.env.AXIOM_INGEST_TOKEN ?? "",
        }
      : {},
    process.env.SITE_URL,
  );
  console.log("Local Worker", (await worker.ready).origin);
}
