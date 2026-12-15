import { once } from "node:events";
import { createServer } from "node:net";
import { main, compatibility, migrations } from "./runtime.ts";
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
import { Miniflare, type Request, Response } from "miniflare";

export async function startLocal(
  secret: string,
  key: string,
  from: string,
  intercept?: (request: Request) => Promise<Response>,
) {
  const props = { main, compatibility, isExternal: true };
  const runtime = getCompatibility(props);
  const { files } = await Effect.runPromise(
    Effect.gen(function* () {
      const bundler = yield* WorkerBundle;
      return yield* bundler.build(
        workerBundleOptions({
          id: "Cloud",
          props,
          compatibility: getToolingCompatibility(runtime, main),
          stack: { name: "Hephaistos", stage: "dev_local" },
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
  const socket = createServer().listen(0, host);
  await once(socket, "listening");
  const address = socket.address();
  await socket[Symbol.asyncDispose]();
  if (!address || typeof address === "string") throw new Error("Missing local port");
  const { port } = address;
  const worker = new Miniflare({
    host,
    port,
    workers: [
      {
        dev: intercept ? { outboundService: { type: "fetcher", handler: intercept } } : {},
        config: {
          name: "cloud",
          compatibilityDate: runtime.date,
          compatibilityFlags: runtime.flags,
          manifest: {
            mainModule: files[0].path,
            modules,
          },
          env: {
            BETTER_AUTH_SECRET: { type: "text", value: secret },
            BASE_URL: { type: "text", value: `http://${host}:${port}` },
            RESEND_API_KEY: { type: "text", value: key },
            EMAIL_FROM: { type: "text", value: from },
            EMAIL_AUDIENCE: { type: "text", value: process.env.EMAIL_AUDIENCE ?? "anyone" },
            DB: { type: "d1", id: "auth" },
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
        input: normalizeMigrationsInput(migrations),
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
  const key = process.env.RESEND_API_KEY;
  const worker = await startLocal(
    process.env.BETTER_AUTH_SECRET || crypto.randomUUID(),
    key || "local",
    process.env.EMAIL_FROM || "local@example.com",
    key
      ? undefined
      : async (request) => {
          if (request.url !== "https://api.resend.com/emails")
            return new Response(null, { status: 403 });
          const { text } = Schema.decodeUnknownSync(Schema.Struct({ text: Schema.String }))(
            await request.json(),
          );
          console.log(text);
          return Response.json({ id: crypto.randomUUID() });
        },
  );
  console.log("Local Worker", (await worker.ready).origin);
}
