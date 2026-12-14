import { once } from "node:events";
import { createServer } from "node:net";
import { main, compatibility, migrations } from "./runtime.ts";
import { drizzle } from "drizzle-orm/d1";
import { migrate } from "drizzle-orm/d1/migrator";
import * as Bundle from "alchemy/Bundle";
import { Effect, Schema } from "effect";
import { Miniflare, type Request, Response } from "miniflare";

export async function startLocal(
  secret: string,
  key: string,
  from: string,
  intercept?: (request: Request) => Promise<Response>,
) {
  const {
    files: [entry],
  } = await Effect.runPromise(
    Bundle.build(
      {
        input: main,
        platform: "neutral",
        external: [/^node:/, /^cloudflare:/],
      },
      { codeSplitting: false },
    ),
  );
  const contents =
    typeof entry.content === "string" ? entry.content : new TextDecoder().decode(entry.content);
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
          compatibilityDate: compatibility.date,
          manifest: {
            mainModule: "worker.js",
            modules: { "worker.js": { type: "esm", contents } },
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
    await migrate(drizzle(await worker.getD1Database("DB")), { migrationsFolder: migrations });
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
