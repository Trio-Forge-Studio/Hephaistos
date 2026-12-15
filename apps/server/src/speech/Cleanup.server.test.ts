import * as Path from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { assert, it } from "@effect/vitest";
import { connect } from "@hephaistos/contracts/client";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { vi } from "vitest";

import * as Server from "../Server.ts";

it.live(
  "cleans a dictation over RPC with the smoke cleaner",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped();
      const template = yield* fs.makeTempDirectoryScoped();
      vi.stubEnv("HEPHAISTOS_SMOKE_CREATE", "1");
      vi.stubEnv("HEPHAISTOS_SMOKE_DIR", home);
      const services = yield* Layer.build(
        Server.layer(
          home,
          Path.resolve(import.meta.dirname, "../../drizzle"),
          { template, prepare: () => Effect.void },
          Path.resolve(import.meta.dirname, "engineWorker.ts"),
        ),
      ).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllEnvs())));
      const client = yield* connect(yield* Server.listen.pipe(Effect.provide(services)));
      const cleaned = yield* client.cleanupDictation({
        transcript: "um make it 42 sorry 24",
        before: "",
        after: "",
        words: ["ObbyKit"],
        model: { provider: "claude", model: "claude-haiku-5-5", effort: "low" },
      });
      assert.strictEqual(cleaned, "Make it 42 sorry 24.");
    }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
  30_000,
);
