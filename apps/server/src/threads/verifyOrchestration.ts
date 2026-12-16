import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ProjectError, type Thread } from "@hephaistos/contracts";
import { connect } from "@hephaistos/contracts/client";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Server from "../Server.ts";
import { prepare } from "../toolchain/Toolchain.ts";

const home = await mkdtemp(join(tmpdir(), "hephaistos-orchestration-"));
const server = Effect.gen(function* () {
  const layer = Server.layer(
    home,
    resolve("apps/server/drizzle"),
    {
      template: resolve("packages/game-template/template"),
      prepare: (folder) =>
        prepare(home, folder).pipe(Effect.mapError((e) => new ProjectError({ reason: e.message }))),
    },
    resolve("apps/server/src/speech/engineWorker.ts"),
  );
  const connection = yield* Server.listen.pipe(Effect.provide(yield* Layer.build(layer)));
  const client = yield* connect(connection);
  const enabled = { enabled: true, custom: [], hidden: [] };
  yield* client.setAgentModels({ providers: { codex: enabled, claude: enabled } });
  return client;
});

const token = randomUUID();
const run = Effect.gen(function* () {
  const client = yield* server;
  const model = Effect.fnUntraced(function* (provider: Thread["provider"]) {
    const info = yield* client.providerInfo({ provider, limits: false });
    assert.equal(info.status, "connected", provider);
    const choice = info.models[0];
    assert(choice, "No available model for " + provider);
    return choice.id;
  });
  const codex = yield* model("codex");
  const claude = yield* model("claude");
  const { id: projectId } = yield* client.createProject({ name: "Relay", parentFolder: home });
  const parent = yield* client.startThread({
    projectId,
    provider: "codex",
    model: codex,
    prompt: [
      "Test the Hephaistos orchestration tools. Do not run shell commands or edit files.",
      "Call orchestrator_capabilities. Perform these two operations once each, in order.",
      `1. Use thread_launch with provider codex, model ${codex}, task: Reply READY only. For any later message, echo its UUID only. Never call tools.`,
      `2. Use delegate_task with provider claude, model ${claude}. Substitute the actual thread ID from step 1 in the following task:`,
      `Use the Hephaistos thread_send tool exactly once to send the message "${token}" to thread <ID>. Then reply SENT followed by a new random eight-letter word you invent. Do nothing else.`,
      "End your turn immediately after delegation. Do not wait for the other agents.",
      "When the delegated task completion wakes you, call thread_list, then task_status on the Claude subagent. Reply with its exact final answer. No other tools.",
    ].join("\n"),
  });
  const finish = (thread: Thread, allowed: string[], turns = 1) =>
    client.watchThread({ threadId: thread.id }).pipe(
      Stream.tap(({ permission, messages }) =>
        Effect.gen(function* () {
          const error = messages.find((m) => m.kind === "error");
          assert(!error, error?.text);
          if (!permission) return;
          const name = permission.tool.replace(/^mcp__hephaistos__/, "");
          const index = allowed.indexOf(name);
          const allow = index >= 0;
          if (allow) allowed.splice(index, 1);
          console.log(thread.provider, name, allow ? "approved" : "denied");
          yield* client.respond({ threadId: thread.id, requestId: permission.id, allow });
        }),
      ),
      Stream.mapAccum(
        () => 0,
        (count, state) => {
          const total = count + state.messages.filter((m) => m.kind === "user").length;
          return [total, [!state.running && total >= turns]];
        },
      ),
      Stream.filter(Boolean),
      Stream.runHead,
    );
  yield* finish(parent, ["orchestrator_capabilities", "thread_launch", "delegate_task"]);
  const threads = yield* client.listThreads({ projectId });
  assert.equal(threads.length, 3);
  assert.equal(new Set(threads.map((t) => t.folder)).size, 3);
  const child = threads.find((t) => t.provider === "claude");
  const peer = threads.find((t) => t.provider === "codex" && t.id !== parent.id);
  assert(child && peer);
  assert.equal(child.initialOptions?.model, claude);
  assert.equal(peer.initialOptions?.model, codex);
  yield* finish(child, ["thread_send"]);
  yield* finish(peer, [], 2);
  console.log("Delegated to", claude, "and delivered a message to", codex);
  yield* finish(parent, ["thread_list", "task_status"], 2);
  return { parent, child, peer };
});

const { parent, child, peer } = await Effect.runPromise(
  run.pipe(Effect.scoped, Effect.timeout("5 minutes")),
);
await Effect.runPromise(
  Effect.gen(function* () {
    const client = yield* server;
    const threads = yield* client.listThreads({ projectId: parent.projectId });
    assert.equal(threads.find((t) => t.id === child.id)?.parentThreadId, parent.id);
    assert(!threads.find((t) => t.id === peer.id)?.parentThreadId);
    const [state] = yield* client
      .watchThread({ threadId: peer.id })
      .pipe(Stream.take(1), Stream.runCollect);
    assert(state);
    const incoming = state.messages.filter((m) => m.kind === "user" && m.text.includes(token));
    assert.equal(incoming.length, 1);
    assert.equal(incoming[0]?.senderThreadId, child.id);
    assert(state.messages.some((m) => m.kind === "assistant" && m.text.includes(token)));
    const lastReply = Effect.fnUntraced(function* (thread: Thread) {
      const [chat] = yield* client
        .watchThread({ threadId: thread.id })
        .pipe(Stream.take(1), Stream.runCollect);
      if (thread.id === parent.id) {
        const prompts = chat?.messages.filter((message) => message.kind === "user");
        assert.equal(prompts?.length, 2);
        assert.equal(prompts[1]?.senderThreadId, child.id);
        assert(prompts[1]?.text.includes(child.id));
      }
      return chat?.messages.findLast((m) => m.kind === "assistant")?.text.trim();
    });
    const answer = yield* lastReply(child);
    assert(answer?.startsWith("SENT") && answer.length > 4);
    assert.equal(yield* lastReply(parent), answer);
    console.log(
      "The child automatically woke its parent once. The parent returned the exact result.",
    );
    console.log("Restart preserved the parent, attributed message and matching reply.");
  }).pipe(Effect.scoped, Effect.timeout("20 seconds")),
);
