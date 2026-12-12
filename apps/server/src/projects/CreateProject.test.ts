import * as Path from "node:path";
import { execFileSync } from "node:child_process";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { assert, it } from "@effect/vitest";
import { ProjectError } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as Database from "../persistence/Database.ts";
import { create } from "./CreateProject.ts";
import { ProjectStore } from "./ProjectStore.ts";

const services = ProjectStore.layer.pipe(
  Layer.provide(
    Database.layer({
      filename: ":memory:",
      migrationsFolder: Path.resolve(import.meta.dirname, "../../drizzle"),
    }),
  ),
  Layer.merge(NodeFileSystem.layer),
);

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const parentFolder = yield* fs.makeTempDirectoryScoped();
  const template = yield* fs.makeTempDirectoryScoped();
  yield* fs.writeFileString(Path.join(template, "game.txt"), "starter");
  const starter = {
    template,
    prepare: (folder: string) =>
      fs.readFileString(Path.join(folder, "game.txt")).pipe(Effect.orDie),
  };
  const input = { name: "My Game", parentFolder };
  return { fs, starter, input, store: yield* ProjectStore };
});

it.effect("creates a committed game and never replaces an existing folder", () =>
  Effect.gen(function* () {
    const { starter, input, store, fs } = yield* fixture;
    yield* fs.writeFileString(Path.join(starter.template, ".env.local"), "local-only");
    const project = yield* create(starter, input);
    assert.isFalse(yield* fs.exists(Path.join(project.folder, ".env.local")));
    assert.deepStrictEqual(yield* store.list, [project]);
    assert.strictEqual(
      execFileSync("git", ["show", "HEAD:game.txt"], { cwd: project.folder, encoding: "utf8" }),
      "starter",
    );
    const file = Path.join(project.folder, "game.txt");
    yield* fs.writeFileString(file, "user edit");
    yield* Effect.flip(create(starter, input));
    assert.strictEqual(yield* fs.readFileString(file), "user edit");
    assert.deepStrictEqual(yield* fs.readDirectory(input.parentFolder), [input.name]);
  }).pipe(Effect.provide(services)),
);

it.effect("does not recreate a missing folder behind an existing project", () =>
  Effect.gen(function* () {
    const { starter, input, store, fs } = yield* fixture;
    const project = yield* create(starter, input);
    yield* fs.rename(project.folder, project.folder + "-moved");
    assert.match((yield* Effect.flip(create(starter, input))).reason, /already belongs/);
    assert.deepStrictEqual(yield* store.list, [project]);
    assert.isFalse(yield* fs.exists(project.folder));
  }).pipe(Effect.provide(services)),
);

it.effect("rejects unsafe names and leaves no project after a failed install", () =>
  Effect.gen(function* () {
    const { starter, input, store, fs } = yield* fixture;
    for (const name of ["", "..", "aux.txt", "a/b", "a\\b", "foo:bar"]) {
      yield* Effect.flip(create(starter, { ...input, name }));
    }
    const failure = new ProjectError({ reason: "Install failed" });
    assert.strictEqual(
      yield* Effect.flip(create({ ...starter, prepare: () => Effect.fail(failure) }, input)),
      failure,
    );
    assert.deepStrictEqual(yield* store.list, []);
    assert.deepStrictEqual(yield* fs.readDirectory(input.parentFolder), []);
  }).pipe(Effect.provide(services)),
);
