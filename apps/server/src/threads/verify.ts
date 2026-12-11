import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Connection } from "@hephaistos/contracts";
import { connect } from "@hephaistos/contracts/client";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

const parentFolder = await mkdtemp(join(tmpdir(), "hephaistos-agent-"));
const home = join(parentFolder, "home");
await mkdir(home);
const execPath = process.execPath;
const runServer = async <A>(task: (connection: Connection) => Promise<A>) => {
  const child = fork(resolve("apps/server/dist/server.cjs"), [], {
    execPath,
    execArgv: [],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", HEPHAISTOS_HOME: home },
    windowsHide: true,
  });
  const exit = once(child, "exit");
  try {
    const [value] = await Promise.race([once(child, "message"), exit]);
    return await task(Schema.decodeUnknownSync(Connection)(value));
  } finally {
    if (child.connected) child.disconnect();
    const [code] = await exit;
    assert.equal(code, 0);
  }
};

const change = String(1000 + Math.floor(Math.random() * 8000));
const result = await runServer((connection) =>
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
      yield* client.sendMessage({
        threadId,
        prompt:
          "In src/shared/config.ts change only startingCount from 0 to " +
          change +
          ". Use Read then Edit, then run the hephaistos MCP build tool. Do not run shell commands or commit. Report the build result briefly.",
      });
      const replies = yield* client.watchThread({ threadId }).pipe(
        Stream.tap((state) =>
          Effect.gen(function* () {
            const request = state.permission;
            if (request) {
              const { tool, description } = request;
              const allow =
                (tool === "Edit" && resolve(thread.folder, description) === config) ||
                tool === "mcp__hephaistos__build";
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
        if (message.kind === "tool" || message.kind === "cost" || message.kind === "error")
          console.log(message.kind, message.text);
      assert(!messages.some((m) => m.kind === "error"));
      assert.equal(
        readFileSync(config, "utf8"),
        before.replace("startingCount: 0", "startingCount: " + change),
      );
      assert.equal(readFileSync(join(project.folder, source), "utf8"), original);
      assert(messages.some((m) => m.kind === "tool" && m.text === "mcp__hephaistos__build"));
      assert(readFileSync(join(thread.folder, "out/shared/config.luau"), "utf8").includes(change));
      console.log("Compiled worktree edit verified. Project stayed unchanged.");
      return { threadId, messages };
    }).pipe(Effect.scoped, Effect.timeout("5 minutes")),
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
