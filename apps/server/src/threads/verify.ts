import assert from "node:assert/strict";
import { execFileSync, fork } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Connection, PublishReply, type Review } from "@hephaistos/contracts";
import { connect } from "@hephaistos/contracts/client";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

const studio = process.argv.includes("--studio");
const parentFolder = await mkdtemp(join(tmpdir(), "hephaistos-agent-"));
const home = join(parentFolder, "home");
await mkdir(home);
const execPath = process.execPath;
type CheckExpired = (review: Review) => Promise<void>;
const runServer = async <A>(
  task: (connection: Connection, checkExpired: CheckExpired) => Promise<A>,
) => {
  const child = fork(resolve("apps/server/dist/server.cjs"), [], {
    execPath,
    execArgv: [],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      HEPHAISTOS_STUDIO_HIDDEN: "1",
      HEPHAISTOS_HOME: home,
    },
    windowsHide: true,
  });
  const exit = once(child, "exit");
  try {
    const [value] = await Promise.race([once(child, "message"), exit]);
    const checkExpired: CheckExpired = async ({ commit, projectId, threadId, requestId }) => {
      const reply = once(child, "message", { signal: AbortSignal.timeout(10000) });
      const nonce = randomUUID();
      child.send({
        type: "publish",
        nonce,
        input: {
          commit,
          projectId,
          threadId,
          requestId,
          placeId: "1",
          universeId: "1",
          apiKey: "",
        },
      });
      const [message] = await reply;
      const response = Schema.decodeUnknownSync(PublishReply)(message);
      assert.equal(response.nonce, nonce);
      assert(!response.result.ok);
      assert.match(response.result.message, /review expired/);
      console.log("The server rejected a declined review on the private IPC channel.");
    };
    return await task(Schema.decodeUnknownSync(Connection)(value), checkExpired);
  } finally {
    if (child.connected) child.disconnect();
    const [code] = await exit;
    assert.equal(code, 0);
  }
};

const change = String(1000 + Math.floor(Math.random() * 8000));
const result = await runServer((connection, checkExpired) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const client = yield* connect(connection);
      const project = yield* client.createProject({ name: "Counter", parentFolder });
      const thread = yield* client.createThread({
        projectId: project.id,
        title: "Change the counter",
      });
      const threadId = thread.id;
      const source = "src/shared/config.ts";
      const config = join(thread.folder, source);
      const before = readFileSync(config, "utf8");
      const original = readFileSync(join(project.folder, source), "utf8");
      console.log("Created game and verified a separate thread worktree.");
      if (studio) {
        yield* client.openStudio({ threadId });
        const [state] = yield* client.watchStudio().pipe(Stream.take(1), Stream.runCollect);
        const status = state?.sessions.find((s) => s.threadId === threadId);
        assert.equal(status?.threadId, threadId);
        assert.equal(status?.phase, "ready");
        console.log(
          "Managed Studio ready on Rojo port",
          status?.port,
          "with companion",
          status?.version,
        );
      }
      yield* client.sendMessage({
        threadId,
        prompt:
          "In src/shared/config.ts change only startingCount from 0 to " +
          change +
          ". Use Read then Edit, then run the hephaistos MCP build tool. Do not run shell commands or commit. Report the build result briefly." +
          (studio
            ? ' Then call hephaistos studio_query with path ["ReplicatedStorage","TS","config"] and properties ["Source"] to prove the changed startingCount synced. Read only this module.'
            : ""),
      });
      const replies = yield* client.watchThread({ threadId }).pipe(
        Stream.tap((state) =>
          Effect.gen(function* () {
            const request = state.permission;
            if (request) {
              const { tool, description } = request;
              const allow =
                (tool === "Edit" && resolve(thread.folder, description) === config) ||
                tool === "mcp__hephaistos__build" ||
                (studio &&
                  tool === "mcp__hephaistos__studio_query" &&
                  description.includes("config") &&
                  description.includes("Source"));
              console.log(tool, allow ? "approved for fixture" : "denied");
              yield* client.respond({ threadId, requestId: request.id, allow });
            }
          }),
        ),
        Stream.takeUntil((state) => !state.running),
        Stream.runCollect,
      );
      const messages = replies.at(-1)!.messages;
      for (const message of messages)
        if (message.kind === "tool" || message.kind === "usage" || message.kind === "error")
          console.log(message.kind, message.usage ?? message.text);
      assert(!messages.some((m) => m.kind === "error"));
      assert.equal(
        readFileSync(config, "utf8"),
        before.replace("startingCount: 0", "startingCount: " + change),
      );
      assert.equal(readFileSync(join(project.folder, source), "utf8"), original);
      assert(messages.some((m) => m.kind === "tool" && m.text === "mcp__hephaistos__build"));
      assert(readFileSync(join(thread.folder, "out/shared/config.luau"), "utf8").includes(change));
      console.log("Compiled worktree edit verified. Project stayed unchanged.");
      if (studio) {
        const hash = createHash("sha256")
          .update(
            readFileSync(join(thread.folder, "out/shared/config.luau"), "utf8").replaceAll(
              "\r\n",
              "\n",
            ),
          )
          .digest("hex");
        const proof = messages.filter(
          (m) => m.kind === "notice" && m.text.startsWith("Studio source"),
        );
        console.log(
          "Compiled hash",
          hash,
          "companion proof",
          proof.map((m) => m.text),
        );
        assert(proof.some((m) => m.text === "Studio source SHA-256 " + hash));
        yield* client.closeStudio({ threadId });
        console.log("Studio closed.");
      }
      yield* Effect.flip(client.requestReview({ threadId }));
      const git = (...args: string[]) =>
        execFileSync("git", args, {
          cwd: thread.folder,
          encoding: "utf8",
          windowsHide: true,
        }).trim();
      git("add", source);
      git(
        "-c",
        "user.name=Hephaistos",
        "-c",
        "user.email=hephaistos@localhost",
        "commit",
        "--no-gpg-sign",
        "-m",
        "Change the starting count",
      );
      const review = yield* client.requestReview({ threadId });
      assert.equal(review.commit, git("rev-parse", "HEAD"));
      assert(review.diff.includes("startingCount: " + change));
      console.log("Review matches the committed change.");
      yield* client.declineReview({ threadId, requestId: review.requestId });
      yield* Effect.promise(() => checkExpired(review));
      return { threadId, messages };
    }).pipe(Effect.scoped, Effect.timeout("10 minutes")),
  ),
);

await runServer((connection) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const client = yield* connect(connection);
      const [state] = yield* client
        .watchThread({ threadId: result.threadId })
        .pipe(Stream.take(1), Stream.runCollect);
      assert.deepEqual(
        state?.messages.map((m) => [m.kind, m.text]),
        result.messages.map((m) => [m.kind, m.text]),
      );
      console.log("Restart restored the conversation.");
    }).pipe(Effect.scoped, Effect.timeout("20 seconds")),
  ),
);
