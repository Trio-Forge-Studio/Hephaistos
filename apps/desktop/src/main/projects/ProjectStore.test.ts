import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";

import * as Database from "../persistence/Database.ts";
import { projects } from "../persistence/schema.ts";
import { ProjectStore } from "./ProjectStore.ts";

// Each test builds this layer again, so each one gets an empty database with the real migrations.
const layer = ProjectStore.layer.pipe(
  Layer.provideMerge(
    Database.layer({
      filename: ":memory:",
      migrationsFolder: NodePath.resolve(import.meta.dirname, "../../../drizzle"),
    }),
  ),
);

describe("ProjectStore", () => {
  it.effect("lists nothing in a new database", () =>
    Effect.gen(function* () {
      const store = yield* ProjectStore;
      assert.deepStrictEqual(yield* store.list, []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("lists projects oldest first", () =>
    Effect.gen(function* () {
      const database = yield* Database.Database;
      yield* database.insert(projects).values([
        { id: "b", name: "Newer", folder: "D:\\games\\newer", createdAt: "2026-12-11T10:00:00Z" },
        { id: "a", name: "Older", folder: "D:\\games\\older", createdAt: "2026-12-10T10:00:00Z" },
      ]);

      const store = yield* ProjectStore;
      const listed = yield* store.list;
      assert.deepStrictEqual(
        listed.map((project) => project.name),
        ["Older", "Newer"],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses two projects in the same folder", () =>
    Effect.gen(function* () {
      const database = yield* Database.Database;
      const project = {
        name: "Game",
        folder: "D:\\games\\game",
        createdAt: "2026-12-11T10:00:00Z",
      };
      yield* database.insert(projects).values({ id: "a", ...project });

      const second = yield* Effect.exit(database.insert(projects).values({ id: "b", ...project }));
      assert.isTrue(Exit.isFailure(second));
    }).pipe(Effect.provide(layer)),
  );
});
