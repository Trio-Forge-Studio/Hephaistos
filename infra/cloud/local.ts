import { main, compatibility, migrations } from "./runtime.ts";
import { drizzle } from "drizzle-orm/d1";
import { migrate } from "drizzle-orm/d1/migrator";
import * as Bundle from "alchemy/Bundle";
import { Effect } from "effect";
import { Miniflare } from "miniflare";

export async function startLocal(secret: string) {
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
  const worker = new Miniflare({
    host: "127.0.0.1",
    port: 0,
    workers: [
      {
        config: {
          name: "cloud",
          compatibilityDate: compatibility.date,
          compatibilityFlags: compatibility.flags,
          manifest: {
            mainModule: "worker.js",
            modules: { "worker.js": { type: "esm", contents } },
          },
          env: {
            BETTER_AUTH_SECRET: { type: "text", value: secret },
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
  const worker = await startLocal(process.env.BETTER_AUTH_SECRET || crypto.randomUUID());
  console.log("Local Worker", (await worker.ready).origin);
}
