import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { it as test, onTestFinished, vi } from "vitest";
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
import { PublishError } from "./OpenCloud.ts";
import { archive } from "../playtest/Evidence.ts";

const services = Database.layer({
  filename: ":memory:",
  migrationsFolder: Path.resolve(import.meta.dirname, "../../drizzle"),
}).pipe(Layer.merge(NodeFileSystem.layer));

const fixture = Effect.gen(function* () {
  const db = yield* Database.Database;
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: folder,
      windowsHide: true,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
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
  return { db, fs, folder, git, commit, approved, thread, threadId, baseCommit };
});

it.live(
  "expires a pending publication when a newer playtest arrives",
  () =>
    Effect.gen(function* () {
      const { fs, thread, threadId, approved } = yield* fixture;
      const home = yield* fs.makeTempDirectoryScoped();
      const gate = yield* make(home, () => Effect.die("Unexpected upload"));
      const review = yield* gate.request(thread);
      yield* archive(
        home,
        { threadId, projectId: thread.projectId, folder: thread.folder },
        approved,
        {
          structuredContent: {
            round: randomUUID(),
            scenario: "boot",
            verdict: "FAIL",
            reasons: [],
          },
        },
      );
      const result = yield* gate.accept(
        { ...review, universeId: "123", placeId: "456", apiKey: "synthetic" },
        thread,
      );
      assert.isFalse(result.ok);
      assert.include(result.message, "results changed");
      const [status] = yield* gate.watch(thread).pipe(Stream.take(1), Stream.runCollect);
      assert.isNull(status?.pending);
      assert.isEmpty(status?.history);
    }).pipe(Effect.scoped, Effect.provide(services)),
  20_000,
);

it.live(
  "MCP requests staging only and a matching native approval publishes once",
  () =>
    Effect.gen(function* () {
      const { db, folder, commit, approved, thread, threadId, baseCommit } = yield* fixture;
      const uploads: string[] = [];
      const gate = yield* make(folder, (input) =>
        Effect.sync(() => {
          uploads.push(input.commit);
          return { version: 42, artifactSha256: "a".repeat(64) };
        }),
      );
      const running = yield* Effect.forkScoped(gate.tool.run({ threadId, folder }, {}));
      const [status] = yield* gate.watch(thread).pipe(
        Stream.filter((s) => !!s.pending),
        Stream.take(1),
        Stream.runCollect,
      );
      const review = status?.pending;
      assert.isOk(review);
      assert.equal(review.target, "staging");
      assert.match(review.diff, /\+reviewed/);
      const input = { ...review, universeId: "123", placeId: "456", apiKey: "synthetic" };
      assert.isFalse((yield* gate.accept({ ...input, target: "live" }, thread)).ok);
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
      const [restored] = yield* gate.watch(thread).pipe(Stream.take(1), Stream.runCollect);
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
      const [retry] = yield* rejected.watch(thread).pipe(Stream.take(1), Stream.runCollect);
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
      const [expired] = yield* uncertain.watch(thread).pipe(Stream.take(1), Stream.runCollect);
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

it.live(
  "a separate live Accept promotes exactly one staging build and pins the two destinations",
  () =>
    Effect.gen(function* () {
      const { folder, commit: save, approved, thread } = yield* fixture;
      const uploads: string[] = [];
      const artifactSha256 = "b".repeat(64);
      const connect = () =>
        make(folder, (input) =>
          Effect.sync(() => {
            uploads.push(input.target);
            if (input.target === "live") assert.equal(input.artifactSha256, artifactSha256);
            return { version: uploads.length, artifactSha256 };
          }),
        );
      const gate = yield* connect();
      assert.match((yield* Effect.flip(gate.request(thread, "live"))).message, /staging/);
      const stage = yield* gate.request(thread);
      const staging = { ...stage, universeId: "123", placeId: "456", apiKey: "synthetic" };
      assert.isTrue((yield* gate.accept(staging, thread)).ok);
      const next = yield* save("after staging");
      const resumed = yield* connect();
      const promotion = yield* resumed.request(thread, "live");
      assert.equal(promotion.stagedId, stage.requestId);
      assert.equal(promotion.stagingVersion, 1);
      assert.equal(promotion.commit, approved);
      assert.match(promotion.diff, /\+reviewed/);
      assert.notMatch(promotion.diff, /after staging/);
      assert.notEqual(promotion.requestId, stage.requestId);
      const live = { ...promotion, universeId: "789", placeId: "900", apiKey: staging.apiKey };
      for (const change of [
        { commit: next },
        { requestId: stage.requestId },
        { placeId: staging.placeId },
        { target: "staging" as const },
      ])
        assert.isFalse((yield* resumed.accept({ ...live, ...change }, thread)).ok);
      assert.deepStrictEqual(uploads, ["staging"]);
      assert.isTrue((yield* resumed.accept(live, thread)).ok);
      assert.isFalse((yield* resumed.accept(live, thread)).ok);
      assert.match((yield* Effect.flip(resumed.request(thread, "live"))).message, /staging/);
      const [status] = yield* resumed.watch(thread).pipe(Stream.take(1), Stream.runCollect);
      assert.equal(status?.last?.target, "live");
      assert.deepStrictEqual(
        status?.history.map(({ target, commit, placeId, version, stagedId }) => ({
          target,
          commit,
          placeId,
          version,
          stagedId,
        })),
        [
          {
            target: "live",
            commit: approved,
            placeId: live.placeId,
            version: 2,
            stagedId: stage.requestId,
          },
          {
            target: "staging",
            commit: approved,
            placeId: staging.placeId,
            version: 1,
            stagedId: null,
          },
        ],
      );
      const another = { ...(yield* resumed.request(thread)), apiKey: staging.apiKey };
      assert.equal(another.placeId, staging.placeId);
      assert.isFalse((yield* resumed.accept({ ...another, universeId: "555" }, thread)).ok);
      assert.isTrue((yield* resumed.accept(another, thread)).ok);
      const promote = { ...(yield* resumed.request(thread, "live")), apiKey: staging.apiKey };
      assert.equal(promote.placeId, live.placeId);
      assert.isFalse((yield* resumed.accept({ ...promote, placeId: "888" }, thread)).ok);
      assert.deepStrictEqual(uploads, ["staging", "live", "staging"]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  20000,
);

it.live(
  "a staging upload from another thread invalidates a pending promotion and refreshes project history",
  () =>
    Effect.gen(function* () {
      const { db, folder, fs, git, thread, approved } = yield* fixture;
      const other = {
        ...thread,
        id: ThreadId.make(randomUUID()),
        folder: Path.join(yield* fs.makeTempDirectoryScoped(), "other"),
        branch: "other",
      };
      git("worktree", "add", "-b", other.branch, other.folder, approved);
      yield* db.insert(threads).values(other);
      const gate = yield* make(folder, () =>
        Effect.succeed({ version: 1, artifactSha256: "c".repeat(64) }),
      );
      const first = {
        ...(yield* gate.request(thread)),
        universeId: "123",
        placeId: "456",
        apiKey: "synthetic",
      };
      assert.isTrue((yield* gate.accept(first, thread)).ok);
      const live = yield* gate.request(thread, "live");
      const replacement = { ...(yield* gate.request(other)), apiKey: first.apiKey };
      assert.isTrue((yield* gate.accept(replacement, other)).ok);
      const [status] = yield* gate.watch(thread).pipe(Stream.take(1), Stream.runCollect);
      assert.isNull(status?.pending);
      assert.equal(status?.last?.threadId, other.id);
      assert.isFalse(
        (yield* gate.accept(
          { ...live, universeId: "123", placeId: "777", apiKey: first.apiKey },
          thread,
        )).ok,
      );
      assert.match((yield* Effect.flip(gate.request(thread, "live"))).message, /thread/);
    }).pipe(Effect.scoped, Effect.provide(services)),
  20000,
);

test.runIf(process.env.HEPHAISTOS_TEST_TOOLCHAIN === "1")(
  "builds a new game at the reviewed commit and publishes identical bytes after two approvals",
  async () => {
    const key = "synthetic-project-key";
    const original = globalThis.fetch;
    const uploads: Buffer[] = [];
    const mock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
      const headers = new Headers(options?.headers);
      if (
        typeof url === "string" &&
        url.startsWith("https://github.com/") &&
        !headers.has("x-api-key") &&
        !options?.body
      )
        return original(url, options);
      const live = uploads.length === 1;
      const place = live ? "222" : "111";
      const host = "https://apis.roblox.com";
      if (url === host + "/universes/v1/places/" + place + "/universe") {
        assert.isFalse(headers.has("x-api-key"));
        return Response.json({ universeId: 123 });
      }
      assert.equal(headers.get("x-api-key"), key);
      if (options?.method === "PATCH") {
        assert.equal(url, host + "/assets/v1/assets/" + place);
        const form = options.body;
        assert(form instanceof FormData);
        const file = form.get("fileContent");
        assert(file instanceof Blob);
        uploads.push(Buffer.from(await file.arrayBuffer()));
        return Response.json({ path: "operations/" + place });
      }
      const published = uploads.length === 1 ? "111" : "222";
      assert.equal(url, host + "/assets/v1/operations/" + published);
      return Response.json({
        path: "operations/" + published,
        done: true,
        response: {
          isPublished: true,
          path: "assets/" + published,
          revisionId: uploads.length === 1 ? "42" : "57",
        },
      });
    });
    onTestFinished(() => mock.mockRestore());
    await Effect.runPromise(
      Effect.gen(function* () {
        const { fs, folder, git, commit, thread } = yield* fixture;
        const home = yield* fs.makeTempDirectoryScoped();
        cpSync(
          fileURLToPath(new URL("../../../../packages/game-template/template", import.meta.url)),
          folder,
          { recursive: true, filter: (path) => !path.endsWith("node_modules") },
        );
        mkdirSync(Path.join(folder, "src", ".forge"));
        writeFileSync(
          Path.join(folder, "src", ".forge", "pairing.ts"),
          "invalid syntax if private files are included",
        );
        writeFileSync(Path.join(folder, ".gitattributes"), "package.json filter=corrupt\n");
        git("add", "-f", ".");
        const approved = yield* commit("starter");
        git("config", "filter.corrupt.smudge", "echo broken");
        const gate = yield* make(home);
        const staging = yield* gate.request(thread);
        writeFileSync(Path.join(folder, "package.json"), "broken");
        git("add", "package.json");
        yield* commit("broken HEAD");
        vi.stubEnv("GIT_CONFIG_COUNT", "1");
        vi.stubEnv("GIT_CONFIG_KEY_0", "filter.corrupt.smudge");
        vi.stubEnv("GIT_CONFIG_VALUE_0", "echo inherited");
        onTestFinished(() => {
          vi.unstubAllEnvs();
        });
        const destination = { universeId: "123", apiKey: key };
        const staged = yield* gate.accept({ ...staging, ...destination, placeId: "111" }, thread);
        assert.deepStrictEqual(staged, { ok: true, version: 42 });
        assert.lengthOf(uploads, 1);
        const restarted = yield* make(home);
        const live = yield* restarted.request(thread, "live");
        assert.equal(live.commit, approved);
        assert.equal(live.stagedId, staging.requestId);
        assert.equal(live.stagingVersion, 42);
        assert.lengthOf(uploads, 1);
        const published = yield* restarted.accept(
          { ...live, ...destination, placeId: "222" },
          thread,
        );
        assert.deepStrictEqual(published, { ok: true, version: 57 });
        assert.lengthOf(uploads, 2);
        const [first, second] = uploads;
        assert.isDefined(first);
        assert.equal(first.subarray(0, 8).toString(), "<roblox!");
        assert.deepStrictEqual(second, first);
        assert.isFalse(existsSync(Path.join(home, "releases", staging.requestId + ".rbxl")));
        const [status] = yield* restarted.watch(thread).pipe(Stream.take(1), Stream.runCollect);
        assert.isDefined(status);
        assert.deepStrictEqual(
          status.history.map((row) => [row.target, row.commit, row.version]),
          [
            ["live", approved, 57],
            ["staging", approved, 42],
          ],
        );
        for (const row of status.history)
          assert.equal(row.artifactSha256, createHash("sha256").update(first).digest("hex"));
        assert.isFalse(JSON.stringify(status).includes(key));
      }).pipe(Effect.scoped, Effect.provide(services)),
    );
  },
  300_000,
);
