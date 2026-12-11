import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import * as Drizzle from "drizzle-orm/effect-sqlite-node";
import { migrate } from "drizzle-orm/effect-sqlite-node/migrator";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export class Database extends Context.Service<Database, Drizzle.EffectSQLiteNodeDatabase>()(
  "@hephaistos/desktop/persistence/Database",
) {}

/** Opens the database and applies every pending migration before anything can query it. */
export const layer = (options: { readonly filename: string; readonly migrationsFolder: string }) =>
  Layer.effect(
    Database,
    Effect.gen(function* () {
      const database = yield* Drizzle.makeWithDefaults();
      yield* migrate(database, { migrationsFolder: options.migrationsFolder });
      return database;
    }),
  ).pipe(Layer.provideMerge(SqliteClient.layer({ filename: options.filename })));
