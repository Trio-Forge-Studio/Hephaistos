import * as Path from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { assert, it } from "@effect/vitest";
import {
  ProjectId,
  ProjectArtwork,
  ProjectIcon,
  ProjectSettings,
  rpcUrl,
} from "@rofoundry/contracts";
import { storyUrl } from "@rofoundry/contracts/ipc";
import { connect } from "@rofoundry/contracts/client";
import { Diagnostics } from "@rofoundry/contracts/diagnostics";
import * as Schema from "effect/Schema";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Layer from "effect/Layer";
import * as FileSystem from "effect/FileSystem";

import * as Server from "./Server.ts";
import * as Worktrees from "./worktrees/Worktrees.ts";
import { archive } from "./playtest/Evidence.ts";
import { encodePng } from "./studio/Screenshot.ts";

const startAt = (directory?: string, git = false, verify: Effect.Effect<void> = Effect.void) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = directory ?? (yield* fs.makeTempDirectoryScoped());
    const template = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(Path.join(template, "starter.txt"), "game");
    return yield* Server.listen.pipe(
      Effect.provide(
        yield* Layer.build(
          Server.layer(
            home,
            Path.resolve(import.meta.dirname, "../drizzle"),
            {
              template,
              prepare: () => Effect.void,
            },
            Path.resolve(import.meta.dirname, "speech/engineWorker.ts"),
            {
              threads: {
                create: (project, id, title) =>
                  git
                    ? Worktrees.create({
                        project,
                        title,
                        dataDirectory: home,
                        threadId: id,
                        prepare: () => Effect.void,
                      })
                    : Effect.succeed({
                        folder: Path.join(project.folder, id),
                        branch: id,
                        baseCommit: "test",
                      }),
                verify: (project, thread) =>
                  git
                    ? Worktrees.verify({
                        project,
                        dataDirectory: home,
                        threadId: thread.id,
                        worktree: thread,
                      })
                    : verify,
                rename: (_, _thread, title, save) => save(title),
                discard: () => Effect.void,
                generateTitle: (provider, name, prompt, model, effort) =>
                  Effect.succeed([provider, model, effort, name, prompt].filter(Boolean).join(" ")),
                run: ({ emit, ask, sessionId, thread, model, effort, fast, onSession, prompt }) =>
                  Effect.promise(async () => {
                    if (prompt === "Interrupt this") {
                      onSession?.("accepted-session");
                      emit({ kind: "tool", text: "Started" });
                      return new Promise<never>(() => {});
                    }
                    emit({ kind: "tool", text: "Edit" });
                    emit({
                      kind: "assistant",
                      text:
                        thread.provider === "codex"
                          ? [thread.provider, model, effort, fast].join(" ")
                          : (sessionId ?? "First"),
                    });
                    if (await ask({ tool: "Edit", description: "config.ts" })) {
                      emit({ kind: "assistant", text: " turn" });
                      emit({
                        kind: "usage",
                        text: "Turn usage",
                        usage:
                          thread.provider === "claude"
                            ? { input: 11, cached: 5, written: 2, output: 4, usd: 0.01 }
                            : { input: 21, cached: 7, written: 0, output: 3 },
                      });
                    }
                    return "Resumed";
                  }),
              },
            },
          ),
        ),
      ),
    );
  });

const start = startAt();

it.live("keeps the diagnostics opt-out across server restarts", () =>
  Effect.gen(function* () {
    const home = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    yield* Effect.scoped(
      Effect.gen(function* () {
        const client = yield* connect(yield* startAt(home));
        assert.isTrue(yield* client.telemetrySetting());
        yield* client.setTelemetry({ enabled: false });
        assert.isFalse(yield* client.telemetrySetting());
      }),
    );
    const client = yield* connect(yield* startAt(home));
    assert.isFalse(yield* client.telemetrySetting());
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live(
  "reviews the exact thread's commit and playtest over RPC before merging",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped();
      const client = yield* connect(yield* startAt(home, true));
      const project = yield* client.createProject({ name: "Game", parentFolder: home });
      const projectId = project.id;
      const thread = yield* client.createThread({ projectId, title: "Feature" });
      const threadId = thread.id;
      const git = (cwd: string, ...args: string[]) =>
        execFileSync("git", args, {
          cwd,
          windowsHide: true,
          encoding: "utf8",
          stdio: "pipe",
        }).trim();
      const commit = (folder: string) => {
        git(
          folder,
          "-c",
          "user.name=Test",
          "-c",
          "user.email=test@localhost",
          "commit",
          "--no-gpg-sign",
          "--allow-empty",
          "-am",
          // Two empty commits on one parent within a second would otherwise share a hash.
          `Edit ${randomUUID()}`,
        );
        return git(folder, "rev-parse", "HEAD");
      };
      const edit = Path.join(thread.folder, "starter.txt");
      yield* fs.writeFileString(edit, "new game");
      const revision = commit(thread.folder);
      git(thread.folder, "branch", "--set-upstream-to=main");
      git(thread.folder, "tag", thread.branch, thread.baseCommit);
      const round = randomUUID();
      const capture = yield* Effect.promise(() =>
        encodePng({ width: 1, height: 1, rgba: "AAAAAA==" }),
      );
      assert.isOk(capture);
      const { data } = capture;
      yield* archive(home, { threadId, projectId, folder: thread.folder }, revision, {
        structuredContent: { round, scenario: "boot", verdict: "PASS", reasons: [] },
        images: [{ name: "hud", mimeType: "image/png", data }],
      });
      const review = yield* client.branchReview({ threadId });
      assert.equal(review.baseBranch, "main");
      assert.equal(review.baseCommit, thread.baseCommit);
      assert.equal(review.branch, thread.branch);
      assert.equal(review.commit, revision);
      assert.isTrue(review.canMerge);
      assert.include(review.diff, "+new game");
      assert.equal(review.evidence[0]?.verdict, "PASS");
      assert.equal(
        yield* client.reviewCapture({ threadId, commit: revision, round, name: "hud" }),
        data,
      );
      yield* Effect.flip(
        client.reviewCapture({ threadId, commit: thread.baseCommit, round, name: "hud" }),
      );
      const stage = yield* client.requestReview({ threadId });
      assert.deepEqual(stage.evidence, review.evidence);
      yield* client.declineReview({ threadId, requestId: stage.requestId });
      yield* Effect.flip(client.requestReview({ threadId, target: "live" }));
      yield* archive(home, { threadId, projectId, folder: thread.folder }, revision, {
        structuredContent: { round: randomUUID(), scenario: "boot", verdict: "FAIL", reasons: [] },
      });
      assert.include((yield* Effect.flip(client.mergeBranch(review))).message, "results changed");
      const failed = yield* client.branchReview({ threadId });
      assert.equal(failed.evidence[0]?.verdict, "FAIL");
      const next = commit(thread.folder);
      yield* Effect.flip(client.mergeBranch({ ...failed, commit: next }));
      yield* Effect.flip(client.mergeBranch(failed));
      assert.equal(git(project.folder, "rev-parse", "HEAD"), thread.baseCommit);
      const current = yield* client.branchReview({ threadId });
      assert.isEmpty(current.evidence);
      yield* client.mergeBranch(current);
      assert.equal(git(project.folder, "rev-parse", "HEAD"), next);
      assert.equal(yield* fs.readFileString(Path.join(project.folder, "starter.txt")), "new game");
      yield* Effect.flip(client.mergeBranch(current));
      assert.isFalse((yield* client.branchReview({ threadId })).canMerge);
      commit(thread.folder);
      const update = yield* client.branchReview({ threadId });
      const local = Path.join(project.folder, "local.txt");
      yield* fs.writeFileString(local, "keep");
      yield* Effect.flip(client.mergeBranch(update));
      assert.equal(yield* fs.readFileString(local), "keep");
      yield* fs.remove(local);
      const clean = yield* client.branchReview({ threadId });
      git(project.folder, "switch", "-c", "(detached)");
      yield* Effect.flip(client.mergeBranch(clean));
      assert.equal(git(project.folder, "rev-parse", "HEAD"), next);
      commit(project.folder);
      const diverged = yield* client.branchReview({ threadId });
      assert.equal(diverged.baseBranch, "(detached)");
      assert.include(diverged.reason, "diverged");
      git(project.folder, "switch", "-c", "main\u2028feature");
      const renamed = yield* client.branchReview({ threadId });
      assert.equal(renamed.baseBranch, "main\u2028feature");
      assert.include(renamed.reason, "diverged");
      git(project.folder, "switch", "--detach");
      const detached = yield* Effect.flip(client.branchReview({ threadId }));
      assert.include(detached.message, "Check out a branch");
    }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
  60_000,
);

it.live(
  "a clean server restart waits for model sync and resumes Claude with a fresh approval",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped();
      const enabled = { enabled: true, hidden: [], custom: [] };
      const settings = { providers: { claude: enabled, codex: enabled } };
      const threadId = yield* Effect.gen(function* () {
        const client = yield* connect(yield* startAt(home));
        yield* client.setAgentModels(settings);
        const project = yield* client.createProject({ name: "Restart", parentFolder: home });
        const { id } = yield* client.startThread({
          projectId: project.id,
          provider: "claude",
          model: "fixture",
          prompt: "Interrupt this",
        });
        yield* client.watchThread({ threadId: id }).pipe(
          Stream.filter((s) => s.messages.some((m) => m.text === "Started")),
          Stream.runHead,
        );
        return id;
      }).pipe(Effect.scoped);
      const verified = yield* Deferred.make<void>();
      const client = yield* connect(yield* startAt(home, false, Deferred.await(verified)));
      const read = client.watchThread({ threadId }).pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.map((rows) => rows[0]!),
      );
      assert.isFalse((yield* read).running);
      yield* client.setAgentModels(settings);
      yield* client.setAgentModels(settings);
      yield* Deferred.succeed(verified, undefined);
      const [pending] = yield* client.watchThread({ threadId }).pipe(
        Stream.filter((s) => !!s.permission),
        Stream.take(1),
        Stream.runCollect,
      );
      assert.isDefined(pending);
      assert.deepStrictEqual(
        pending.messages.map((m) => m.text),
        [
          "Interrupt this",
          "Started",
          "Turn stopped.",
          "Continuing after the server restarted.",
          "Edit",
          "accepted-session",
        ],
      );
      yield* client.respond({ threadId, requestId: pending.permission!.id, allow: true });
      const done = yield* read.pipe(Effect.repeat({ until: (s) => !s.running }));
      assert.isTrue(done.messages.some((m) => m.text === "accepted-session turn"));
    }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("records startup and correlates WebSocket RPC calls with service spans", () =>
  Effect.gen(function* () {
    const server = yield* Layer.build(Layer.fresh(Diagnostics.layer));
    const connection = yield* start.pipe(Effect.provide(server));
    const client = yield* connect(connection);
    yield* client.listProjects();
    const { snapshot } = yield* Diagnostics;
    const renderer = yield* snapshot;
    const { spans, logs } = yield* Diagnostics.use((service) => service.snapshot).pipe(
      Effect.provide(server),
    );
    assert.notInclude(JSON.stringify({ spans, logs, renderer }), connection.token);
    assert.isTrue(spans.some((span) => span.name === "migrate"));
    const rpc = renderer.spans.find(
      (span) => span.name === "listProjects" && span.kind === "client",
    );
    const handler = spans.find((span) => span.name === "listProjects" && span.kind === "server");
    assert.isDefined(rpc);
    assert.isDefined(handler);
    assert.strictEqual(handler.parentSpanId, rpc.spanId);
    assert.strictEqual(handler.traceId, rpc.traceId);
    assert.isTrue(
      spans.some(
        (span) => span.name === "ProjectStore.list" && span.parentSpanId === handler.spanId,
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeFileSystem.layer, Diagnostics.layer))),
);

it.live("only the launcher credential can read the migrated database over WebSocket", () =>
  Effect.gen(function* () {
    const connection = yield* start;
    for (const token of [undefined, "invalid", "0".repeat(64)]) {
      const rejected = yield* Effect.callback<boolean>((resume) => {
        const socket = new WebSocket(rpcUrl(connection), token);
        socket.addEventListener("open", () => resume(Effect.succeed(false)));
        socket.addEventListener("error", () => resume(Effect.succeed(true)));
        return Effect.sync(() => socket.close());
      });
      assert.isTrue(rejected);
    }
    const client = yield* connect(connection);
    assert.deepStrictEqual(yield* client.listProjects(), []);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("only the launcher credential can ask for a story bundle", () =>
  Effect.gen(function* () {
    const connection = yield* start;
    const read = (authorization?: string) =>
      Effect.promise(() =>
        fetch(storyUrl(connection, "rofoundry-story-closed", "bundle.json"), {
          headers: authorization ? { authorization } : {},
        }),
      ).pipe(Effect.map((response) => response.status));
    assert.strictEqual(yield* read(), 401);
    assert.strictEqual(yield* read("Bearer " + "0".repeat(64)), 401);
    assert.strictEqual(yield* read("Bearer " + connection.token), 404);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("one client can disconnect while another continues to query the same store", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const connection = yield* start;
    const client = yield* connect(connection);
    const info = yield* client.serverInfo();
    const project = yield* Effect.gen(function* () {
      const other = yield* connect(connection);
      assert.deepStrictEqual(yield* other.serverInfo(), info);
      return yield* other.createProject({ name: "Test game", parentFolder: info.dataDirectory });
    }).pipe(Effect.scoped);
    assert.isTrue(yield* fs.exists(info.databasePath));
    assert.deepStrictEqual(yield* client.listProjects(), [project]);
    const duplicate = yield* Effect.flip(
      client.createProject({ name: project.name, parentFolder: info.dataDirectory }),
    );
    assert.match(duplicate.message, /already exists/);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("keeps earlier usage and the history cursor through a turn and resubscription", () =>
  Effect.gen(function* () {
    const client = yield* connect(yield* start);
    const { dataDirectory, databasePath } = yield* client.serverInfo();
    const project = yield* client.createProject({ name: "History", parentFolder: dataDirectory });
    const { id: threadId } = yield* client.createThread({ projectId: project.id, title: "Long" });
    const usage = { input: 10, cached: 2, written: 3, output: 4, usd: 0.5 };
    const ids = Array.from({ length: 21 }, () => randomUUID());
    {
      using db = new DatabaseSync(databasePath);
      const insert = db.prepare(
        "INSERT INTO turns (id, threadId, prompt, createdAt, result) VALUES (?, ?, ?, '1', ?)",
      );
      const result = JSON.stringify([{ id: "old", kind: "usage", text: "Turn usage", usage }]);
      for (const [i, id] of ids.entries()) insert.run(id, threadId, String(i), i ? "[]" : result);
    }

    const watch = client.watchThread({ threadId });
    const updates = yield* Stream.toQueue(watch, { capacity: 1 });
    const initial = yield* Queue.take(updates);
    assert.strictEqual(initial.before, ids[1]);
    assert.deepStrictEqual(initial.earlierUsage, { ...usage, tokenTurns: 1, costTurns: 1 });
    yield* client.sendMessage({ threadId, prompt: "Next" });
    const pending = yield* Queue.take(updates).pipe(
      Effect.repeat({ until: (state) => !!state.permission }),
    );
    assert.strictEqual(pending.before, initial.before);
    assert.deepStrictEqual(pending.earlierUsage, initial.earlierUsage);
    assert.strictEqual(pending.messages.at(-3)?.text, "Next");
    const [reopened] = yield* watch.pipe(Stream.take(1), Stream.runCollect);
    assert.deepStrictEqual(reopened, pending);
    yield* client.respond({ threadId, requestId: pending.permission!.id, allow: true });
    const done = yield* Queue.take(updates).pipe(
      Effect.repeat({ until: (state) => !state.running }),
    );
    assert.strictEqual(done.before, initial.before);
    assert.deepStrictEqual(done.earlierUsage, initial.earlierUsage);
    assert.strictEqual(done.messages.at(-2)?.text, "First turn");
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("routes permissions and interruptions only to the requesting turn", () =>
  Effect.gen(function* () {
    const connection = yield* start;
    const client = yield* connect(connection);
    const info = yield* client.serverInfo();
    const project = yield* client.createProject({
      name: "Conversation",
      parentFolder: info.dataDirectory,
    });
    const threads = yield* Stream.toQueue(client.watchThreads({ projectId: project.id }), {
      capacity: 1,
    });
    assert.deepStrictEqual(yield* Queue.take(threads), []);
    const { id: threadId } = yield* client.startThread({
      projectId: project.id,
      prompt: "Change config",
      provider: "claude",
    });
    const renamed = yield* Queue.take(threads).pipe(
      Effect.repeat({ until: (items) => items[0]?.title === "claude Conversation Change config" }),
    );
    assert.strictEqual(renamed[0]?.id, threadId);
    const other = yield* client.startThread({
      projectId: project.id,
      provider: "codex",
      prompt: "Update Codex",
      textModel: { provider: "claude", model: "title-model", effort: "low" },
      model: "local-test",
      effort: "high",
      fast: true,
    });
    const both = yield* Queue.take(threads).pipe(
      Effect.repeat({
        until: (items) => items[1]?.title === "claude title-model low Conversation Update Codex",
      }),
    );
    assert.strictEqual(both[1]?.branch, "claude title-model low Conversation Update Codex");
    assert.deepStrictEqual(both[1]?.initialOptions, {
      model: "local-test",
      effort: "high",
      fast: true,
    });
    assert.deepStrictEqual(
      both.map((item) => item.id),
      [threadId, other.id],
    );
    assert.deepEqual(
      both.map((t) => t.provider),
      ["claude", "codex"],
    );
    const wait = (running: boolean) =>
      client.watchThread({ threadId: other.id }).pipe(
        Stream.filter((state) => (running ? !!state.permission : !state.running)),
        Stream.take(1),
        Stream.runCollect,
        Effect.map((rows) => rows[0]!),
      );
    const updates = yield* Stream.toQueue(client.watchThread({ threadId }), { capacity: 1 });
    const pending = Queue.take(updates).pipe(
      Effect.repeat({ until: (state) => !!state.permission }),
    );
    const idle = Queue.take(updates).pipe(Effect.repeat({ until: (state) => !state.running }));
    for (const [index, text] of ["First turn", "Resumed turn"].entries()) {
      if (index > 0) yield* client.sendMessage({ threadId, prompt: "Update config" });
      const { permission, messages } = yield* pending;
      assert.deepStrictEqual(
        messages.filter((message) => message.kind === "user").map((message) => message.text),
        ["Change config", "Update config"].slice(0, index + 1),
      );
      const requestId = permission!.id;
      yield* Effect.flip(client.sendMessage({ threadId, prompt: "race" }));
      yield* Effect.flip(client.respond({ threadId: other.id, requestId, allow: true }));
      yield* client.respond({ threadId, requestId, allow: true });
      yield* Effect.flip(client.respond({ threadId, requestId, allow: true }));
      const done = yield* idle;
      assert.strictEqual(done.messages.at(-2)?.text, text);
      assert.strictEqual(done.messages.at(-2)?.id, messages.at(-1)?.id);
      assert.strictEqual(done.messages.at(-3), messages.at(-2));
      assert.isNull(done.permission);
    }
    yield* client.sendMessage({ threadId, prompt: "Deny this" });
    const waiting = yield* pending;
    yield* client.respond({ threadId, requestId: waiting.permission!.id, allow: false });
    assert.strictEqual((yield* idle).messages, waiting.messages);
    yield* client.sendMessage({ threadId, prompt: "Stop this" });
    yield* pending;
    const second = yield* wait(true);
    yield* client.interrupt({ threadId });
    const stopped = yield* idle;
    assert.strictEqual(stopped.messages.at(-1)?.text, "Turn stopped.");
    const reconnected = yield* connect(connection);
    const [restored] = yield* reconnected
      .watchThread({ threadId })
      .pipe(Stream.take(1), Stream.runCollect);
    assert.deepStrictEqual(restored, stopped);
    yield* client.respond({ threadId: other.id, requestId: second.permission!.id, allow: true });
    assert.strictEqual(
      (yield* wait(false)).messages.at(-2)?.text,
      "codex local-test high true turn",
    );
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live(
  "concurrent Claude and Codex approvals and usage stay separate across a server restart",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped();
      const threads = yield* Effect.gen(function* () {
        const client = yield* connect(yield* startAt(home));
        const project = yield* client.createProject({ name: "Bramble Bay", parentFolder: home });
        const pair = yield* Effect.all(
          (["claude", "codex"] as const).map((provider) =>
            client.createThread({ projectId: project.id, title: provider, provider }),
          ),
        );
        const pending = yield* Effect.forEach(
          pair,
          ({ id: threadId, provider }) =>
            Effect.gen(function* () {
              yield* client.sendMessage({ threadId, prompt: "Edit " + provider });
              const [request] = yield* client.watchThread({ threadId }).pipe(
                Stream.filter((state) => state.permission !== null),
                Stream.take(1),
                Stream.runCollect,
              );
              return { threadId, requestId: request!.permission!.id, allow: true };
            }),
          { concurrency: "unbounded" },
        );
        const [activity] = yield* client
          .watchThreadActivity()
          .pipe(Stream.take(1), Stream.runCollect);
        assert.deepEqual(
          activity!.threads,
          Object.fromEntries(pair.map((thread) => [thread.id, "waiting"])),
        );
        for (const request of pending) {
          const other = pending.find((p) => p.threadId !== request.threadId)!;
          const denied = yield* Effect.flip(
            client.respond({ ...request, threadId: other.threadId }),
          );
          assert.match(denied.message, /expired/);
        }
        yield* Effect.forEach(pending, (request) => client.respond(request), {
          concurrency: "unbounded",
        });
        for (const { threadId } of pending)
          yield* client.watchThread({ threadId }).pipe(
            Stream.filter((state) => !state.running),
            Stream.take(1),
            Stream.runDrain,
          );
        const [done] = yield* client.watchThreadActivity().pipe(Stream.take(1), Stream.runCollect);
        assert.deepEqual(done, {
          threads: Object.fromEntries(pair.map((thread) => [thread.id, "done"])),
          projects: { [project.id]: { working: 0, done: 2, waiting: 0, failed: 0 } },
        });
        const { snapshot } = yield* Diagnostics;
        const { spans } = yield* snapshot;
        for (const thread of pair) {
          const turn = spans.find(
            (span) => span.threadId === thread.id && span.name === `Agent.turn.${thread.provider}`,
          );
          assert.strictEqual(turn?.outcome, "success");
        }
        return pair;
      }).pipe(Effect.scoped);
      const reopened = yield* connect(yield* startAt(home));
      const [fresh] = yield* reopened.watchThreadActivity().pipe(Stream.take(1), Stream.runCollect);
      assert.deepEqual(fresh, { threads: {}, projects: {} });
      for (const thread of threads) {
        const [state] = yield* reopened
          .watchThread({ threadId: thread.id })
          .pipe(Stream.take(1), Stream.runCollect);
        assert.equal(state!.messages[0]?.text, "Edit " + thread.provider);
        assert.deepEqual(
          state!.messages.filter((m) => m.kind === "usage").map((m) => m.usage),
          thread.provider === "claude"
            ? [{ input: 11, cached: 5, written: 2, output: 4, usd: 0.01 }]
            : [{ input: 21, cached: 7, written: 0, output: 3 }],
        );
        assert.isNull(state!.permission);
        assert.isFalse(state!.running);
      }
    }).pipe(Effect.scoped, Effect.provide([NodeFileSystem.layer, Diagnostics.layer])),
);

it.live("persists a thread and isolates project memory through restart", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped();
    const { thread, other, fact } = yield* Effect.gen(function* () {
      const client = yield* connect(yield* startAt(home));
      const { id: projectId } = yield* client.createProject({ name: "First", parentFolder: home });
      const second = yield* client.createProject({ name: "Second", parentFolder: home });
      const created = yield* client.createThread({
        projectId,
        provider: "codex",
        title: "Review",
      });
      const saved = yield* client.saveFact({
        projectId,
        fact: { title: "HUD", kind: "convention", body: "Keep the score visible." },
      });
      yield* Effect.flip(
        client.deleteFact({
          projectId: second.id,
          previous: { id: saved.id, revision: saved.revision },
        }),
      );
      return { thread: created, other: second.id, fact: saved };
    }).pipe(Effect.scoped);
    const reopened = yield* connect(yield* startAt(home));
    const projectId = thread.projectId;
    assert.deepEqual((yield* reopened.listThreads({ projectId }))[0], thread);
    const facts = (id: typeof projectId) =>
      reopened.watchMemory({ projectId: id }).pipe(Stream.take(1), Stream.runCollect);
    assert.deepEqual(yield* facts(other), [[]]);
    assert.deepEqual(yield* facts(projectId), [[fact]]);
    const previous = { id: fact.id, revision: fact.revision };
    const next = yield* reopened.saveFact({
      projectId,
      previous,
      fact: { title: fact.title, kind: fact.kind, body: "Keep the score on the left." },
    });
    yield* Effect.flip(reopened.deleteFact({ projectId, previous }));
    yield* reopened.deleteFact({ projectId, previous: { id: next.id, revision: next.revision } });
    assert.deepEqual(yield* facts(projectId), [[]]);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("keeps the game folder and snapshots settings only for new threads", () =>
  Effect.gen(function* () {
    const client = yield* connect(yield* start);
    const { dataDirectory } = yield* client.serverInfo();
    const project = yield* client.createProject({ name: "Original", parentFolder: dataDirectory });
    const projectId = project.id;
    assert.deepStrictEqual(project.icon, { kind: "automatic" });
    const first = yield* client.createThread({ projectId, title: "First" });
    assert.strictEqual(first.defaultModel, null);
    const settings = {
      name: "Renamed",
      icon: { kind: "lucide", name: "FerrisWheel", color: "#8b5cf6" },
      defaultModel: { provider: "claude", model: "sonnet", effort: "high" },
    } as const;
    yield* client.updateProject({ projectId, settings: { name: settings.name } });
    yield* client.updateProject({ projectId, settings: { icon: settings.icon } });
    yield* client.updateProject({ projectId, settings: { defaultModel: settings.defaultModel } });
    assert.deepStrictEqual(yield* client.listProjects(), [
      {
        ...project,
        ...settings,
        defaultModel: "sonnet",
        defaultProvider: "claude",
        defaultEffort: "high",
      },
    ]);
    const next = yield* client.createThread({ projectId, title: "Next" });
    assert.strictEqual(next.defaultModel, "sonnet");
    assert.deepStrictEqual(next.initialOptions, { model: "sonnet", effort: "high" });
    const codex = yield* client.createThread({ projectId, title: "Codex", provider: "codex" });
    assert.strictEqual(codex.defaultModel, null);
    yield* client.updateProject({
      projectId,
      settings: { defaultModel: { provider: "codex", model: "codex-custom" } },
    });
    const changed = (yield* client.listProjects())[0];
    assert.strictEqual(changed?.defaultEffort, null);
    assert.strictEqual(changed?.defaultProvider, "codex");
    const selected = yield* client.createThread({
      projectId,
      title: "Selected",
    });
    assert.strictEqual(selected.provider, "codex");
    assert.strictEqual(selected.defaultModel, "codex-custom");
    const emoji = { kind: "emoji", value: "👩🏽‍💻" } as const;
    yield* client.updateProject({ projectId, settings: { icon: emoji } });
    assert.deepStrictEqual((yield* client.listProjects())[0]?.icon, emoji);
    const logo = {
      kind: "logo",
      src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAAnSURBVHhe7cEBDQAAAMKg909tDjegAAAAAAAAAAAAAAAAAAAAgHcDQEAAAVkKewwAAAAASUVORK5CYII=",
    } as const;
    yield* client.updateProject({ projectId, settings: { icon: logo } });
    assert.deepStrictEqual((yield* client.listProjects())[0]?.icon, logo);
    yield* client.updateProject({
      projectId,
      settings: {
        name: project.name,
        icon: project.icon,
        defaultModel: null,
      },
    });
    assert.deepStrictEqual(yield* client.listProjects(), [project]);
    const threads = yield* client.listThreads({ projectId });
    assert.deepStrictEqual(
      threads.find((t) => t.id === first.id),
      first,
    );
    assert.deepStrictEqual(
      threads.find((t) => t.id === next.id),
      next,
    );
    yield* Effect.flip(client.updateProject({ projectId, settings: {} }));
    yield* Effect.flip(client.updateProject({ settings, projectId: ProjectId.make("missing") }));
    assert.deepStrictEqual(yield* client.listProjects(), [project]);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it("accepts a single emoji including flags, skin tones and joined sequences", () => {
  const valid = Schema.is(ProjectIcon);
  for (const value of ["🚀", "🇧🇴", "☁️", "⚙", "👍🏾", "🧑‍🚀", "1️⃣", "👨‍👩‍👧‍👦"])
    assert.isTrue(valid({ kind: "emoji", value }));
  for (const value of ["", "A", "1", "🇧", "🚀✨", "hello 👋", "🐱‍🐶"])
    assert.isFalse(valid({ kind: "emoji", value }));
});

it.live("keeps artwork per project across restarts without changing project listings", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped();
    const image =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAeAAAAFwAQAAAABIyZV7AAAAKklEQVR4nO3BAQEAAACAkP6v7ggKAAAAAAAAAAAAAAAAAAAAAAAAAAAAGFewAAFHY2PmAAAAAElFTkSuQmCC";
    const [first, second] = yield* Effect.gen(function* () {
      const client = yield* connect(yield* startAt(home));
      const castle = yield* client.createProject({ name: "Castle", parentFolder: home });
      const lake = yield* client.createProject({ name: "Lake", parentFolder: home });
      const projectId = castle.id;
      assert.deepStrictEqual(yield* client.getProjectArtwork({ projectId }), {
        kind: "none",
        image: null,
        hidden: false,
      });
      yield* client.updateProjectArtwork({
        projectId,
        artwork: { kind: "sky", image: null, hidden: false },
      });
      assert.deepStrictEqual(yield* client.getProjectArtwork({ projectId }), {
        kind: "sky",
        image: null,
        hidden: false,
      });
      yield* client.updateProjectArtwork({
        projectId,
        artwork: { kind: "image", image, hidden: true },
      });
      yield* client.updateProjectArtwork({
        projectId: lake.id,
        artwork: { kind: "peaks", image: null, hidden: false },
      });
      return [castle, lake] as const;
    }).pipe(Effect.scoped);
    const client = yield* connect(yield* startAt(home));
    const projectId = first.id;
    assert.deepStrictEqual(yield* client.getProjectArtwork({ projectId }), {
      kind: "image",
      image,
      hidden: true,
    });
    assert.deepStrictEqual(yield* client.getProjectArtwork({ projectId: second.id }), {
      kind: "peaks",
      image: null,
      hidden: false,
    });
    yield* client.updateProjectArtwork({
      projectId,
      artwork: { kind: "none", image, hidden: false },
    });
    assert.deepStrictEqual(yield* client.getProjectArtwork({ projectId }), {
      kind: "none",
      image,
      hidden: false,
    });
    assert.sameDeepMembers([...(yield* client.listProjects())], [first, second]);
    const missing = ProjectId.make("missing");
    yield* Effect.flip(client.getProjectArtwork({ projectId: missing }));
    yield* Effect.flip(
      client.updateProjectArtwork({
        projectId: missing,
        artwork: { kind: "sky", image: null, hidden: false },
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it("rejects unknown artwork, missing images, external sources and oversized or unscaled images", () => {
  const valid = Schema.is(ProjectArtwork);
  assert.isFalse(valid({ kind: "other", image: null, hidden: false }));
  for (const image of [
    null,
    "https://example.com/image.png",
    "data:image/svg+xml;base64,AAAA",
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABA",
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAeAAAAFw" + "A".repeat(1024 * 1024),
  ])
    assert.isFalse(valid({ kind: "image", image, hidden: false }));
});

it("rejects invalid names, model IDs, icon data, external logos and oversized images", () => {
  for (const settings of [
    { name: "" },
    { name: "   " },
    { name: " Sky" },
    { name: "x".repeat(256) },
    { defaultModel: { provider: "claude", model: "bad model" } },
    { defaultModel: { provider: "codex", model: "custom", effort: "unknown" } },
  ])
    assert.isFalse(Schema.is(ProjectSettings)(settings));
  const valid = Schema.is(ProjectIcon);
  assert.isTrue(valid({ kind: "lucide", name: "Rocket" }));
  assert.isFalse(valid({ kind: "lucide", name: "../unknown" }));
  assert.isFalse(valid({ kind: "lucide", name: "Box", color: "url(https://example.com)" }));
  for (const src of [
    "https://example.com/image.png",
    "data:image/svg+xml;base64,AAAA",
    "data:image/png;base64,broken",
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABA" + "A".repeat(32768),
  ])
    assert.isFalse(valid({ kind: "logo", src }));
});
