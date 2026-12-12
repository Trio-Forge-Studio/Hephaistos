import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as Path from "node:path";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { it, assert } from "@effect/vitest";
import { ProjectId, ThreadId, type Thread } from "@hephaistos/contracts";
import * as Fiber from "effect/Fiber";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Database from "../persistence/Database.ts";
import { projects, threads, publications } from "../persistence/schema.ts";
import { make } from "./Approvals.ts";
import { PublishError } from "./Publisher.ts";

const services = Database.layer({
  filename: ":memory:",
  migrationsFolder: Path.resolve(import.meta.dirname, "../../drizzle"),
}).pipe(Layer.merge(NodeFileSystem.layer));

it.live(
  "MCP requests review only and a matching native approval publishes once",
  () =>
    Effect.gen(function* () {
      const db = yield* Database.Database;
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* fs.makeTempDirectoryScoped();
      const git = (...args: string[]) =>
        execFileSync("git", args, { cwd: folder, windowsHide: true, encoding: "utf8" }).trim();
      git("init", "-b", "main");
      const commit = (text: string) =>
        Effect.gen(function* () {
          yield* fs.writeFileString(Path.join(folder, "game.txt"), text);
          git("add", "game.txt");
          git(
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "commit",
            "--no-gpg-sign",
            "-m",
            text,
          );
          return git("rev-parse", "HEAD");
        });
      const baseCommit = yield* commit("initial");
      const approved = yield* commit("reviewed");
      const projectId = ProjectId.make(randomUUID());
      const threadId = ThreadId.make(randomUUID());
      const createdAt = new Date().toISOString();
      const thread: Thread = {
        defaultModel: null,
        id: threadId,
        projectId,
        folder,
        branch: "main",
        title: "Test",
        provider: "claude",
        baseCommit,
        createdAt,
      };
      yield* db.insert(projects).values({ id: projectId, name: "Game", createdAt, folder });
      yield* db.insert(threads).values(thread);
      const uploads: string[] = [];
      const gate = yield* make(folder, (input) =>
        Effect.sync(() => {
          uploads.push(input.commit);
          return { version: 42 };
        }),
      );
      const running = yield* Effect.forkScoped(gate.tool.run({ threadId, folder }, {}));
      const [status] = yield* gate.watch(threadId).pipe(
        Stream.filter((s) => !!s.pending),
        Stream.take(1),
        Stream.runCollect,
      );
      const review = status?.pending;
      assert.isOk(review);
      assert.match(review.diff, /\+reviewed/);
      const input = { ...review, universeId: "123", placeId: "456", apiKey: "synthetic" };
      assert.isFalse((yield* gate.accept({ ...input, commit: baseCommit }, thread)).ok);
      assert.isFalse(
        (yield* gate.accept({ ...input, threadId: ThreadId.make(randomUUID()) }, thread)).ok,
      );
      assert.deepStrictEqual(uploads, []);
      yield* commit("newer");
      const responses = yield* Effect.all(
        [gate.accept(input, thread), gate.accept(input, thread)],
        { concurrency: 2 },
      );
      assert.equal(responses.filter((result) => result.ok).length, 1);
      const request = yield* Fiber.join(running);
      assert.equal(request.structuredContent.commit, approved);
      assert.equal(request.structuredContent.version, 42);
      assert.deepStrictEqual(uploads, [approved]);
      const [restored] = yield* gate.watch(threadId).pipe(Stream.take(1), Stream.runCollect);
      assert.equal(restored?.last?.version, 42);
      assert.isNull(restored?.pending);
      const [row] = yield* db.select().from(publications);
      assert.equal(row?.commit, approved);
      assert.equal(row?.version, 42);
      assert.isTrue(!!row?.acceptedBy);
      assert.isFalse(JSON.stringify(row).includes("synthetic"));
      const rejected = yield* make(folder, () =>
        Effect.fail(new PublishError({ message: "Invalid key", uncertain: false })),
      );
      const rejectedReview = yield* rejected.request(thread);
      const rejectedInput = {
        ...input,
        requestId: rejectedReview.requestId,
        commit: rejectedReview.commit,
      };
      assert.isFalse((yield* rejected.accept(rejectedInput, thread)).ok);
      const [retry] = yield* rejected.watch(threadId).pipe(Stream.take(1), Stream.runCollect);
      assert.equal(retry?.pending?.requestId, rejectedReview.requestId);
      const uncertain = yield* make(folder, () =>
        Effect.fail(new PublishError({ message: "Unknown outcome", uncertain: true })),
      );
      const uncertainReview = yield* uncertain.request(thread);
      assert.isFalse(
        (yield* uncertain.accept(
          { ...rejectedInput, requestId: uncertainReview.requestId },
          thread,
        )).ok,
      );
      const [expired] = yield* uncertain.watch(threadId).pipe(Stream.take(1), Stream.runCollect);
      assert.isNull(expired?.pending);
      const next = yield* gate.request(thread);
      assert.match(next.diff, /\+newer/);
      assert.match(next.diff, /-reviewed/);
      yield* gate.decline(next);
      assert.isFalse(
        (yield* gate.accept({ ...input, requestId: next.requestId, commit: next.commit }, thread))
          .ok,
      );
      assert.deepStrictEqual(uploads, [approved]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  20000,
);
