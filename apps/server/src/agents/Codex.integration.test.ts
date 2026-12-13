import * as Memory from "../projects/Memory.ts";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { ProjectId, ThreadId, type Thread, type Message } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { makeServices } from "../threads/Runtime.ts";

it.skipIf(process.env.HEPHAISTOS_TEST_CODEX !== "1")(
  "runs the pinned Codex CLI against a local model and resumes with isolated tools",
  { timeout: 60000 },
  async () => {
    const root = resolve(import.meta.dirname, "../../../../.hephaistos");
    await mkdir(root, { recursive: true });
    const home = await mkdtemp(join(root, "codex-test-"));
    const folder = join(home, "game");
    const thread: Thread = {
      defaultModel: null,
      id: ThreadId.make(randomUUID()),
      projectId: ProjectId.make(randomUUID()),
      title: "Test",
      provider: "codex",
      folder,
      branch: "test",
      baseCommit: "test",
      createdAt: "",
    };
    let requests = 0;
    const bodies: string[] = [];
    const model = createServer((request, response) => {
      let body = "";
      request
        .setEncoding("utf8")
        .on("data", (chunk: string) => {
          body += chunk;
        })
        .on("end", () => bodies.push(body));
      if (request.url !== "/v1/responses") {
        response.writeHead(404).end();
        return;
      }
      const n = ++requests;
      const id = "resp_" + n;
      const isCall = n === 1 || n === 3;
      const text = n === 5 ? "Check the counter on mobile." : "Done";
      const item = isCall
        ? {
            type: "function_call",
            id: "fc_" + n,
            call_id: "call_" + n,
            name: "probe",
            arguments: "{}",
          }
        : {
            type: "message",
            id: "msg_" + n,
            role: "assistant",
            status: "completed",
            content: [{ type: "output_text", text, annotations: [] }],
          };
      response.writeHead(200, { "content-type": "text/event-stream" });
      const emit = (type: string, params: object) =>
        response.write("data: " + JSON.stringify({ type, ...params }) + "\n\n");
      emit("response.created", { response: { id, status: "in_progress", output: [] } });
      emit("response.output_item.added", {
        output_index: 0,
        item: isCall ? { ...item, arguments: "" } : { ...item, content: [] },
      });
      if (!isCall)
        emit("response.output_text.delta", {
          item_id: item.id,
          output_index: 0,
          content_index: 0,
          delta: text,
        });
      emit("response.output_item.done", { output_index: 0, item });
      emit("response.completed", {
        response: {
          id,
          status: "completed",
          output: [item],
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
        },
      });
      response.end();
    });
    onTestFinished(async () => {
      vi.unstubAllEnvs();
      model.closeAllConnections();
      model.close();
      await rm(home, { recursive: true, force: true, maxRetries: 10 });
    });
    await mkdir(folder);
    await new Promise<void>((ready, reject) =>
      model.once("error", reject).listen(0, "127.0.0.1", ready),
    );
    const address = model.address();
    if (!address || typeof address === "string") throw new Error("Missing test port");
    const url = "http://127.0.0.1:" + address.port;
    await writeFile(
      join(home, "config.toml"),
      [
        'model_provider = "local_test"',
        "[model_providers.local_test]",
        'name = "local test"',
        'base_url = "' + url + '/v1"',
        'wire_api = "responses"',
        "supports_websockets = false",
        "requires_openai_auth = false",
        "[mcp_servers.extra]",
        'url = "' + url + '/extra"',
      ].join("\n"),
    );
    vi.stubEnv("CODEX_HOME", home);
    vi.stubEnv("OPENAI_API_KEY", undefined);
    const approved = vi.fn(async () => true);
    const messages: Omit<Message, "id">[] = [];
    const probe = vi.fn(() => Effect.succeed({ structuredContent: { ok: true } }));
    await Effect.runPromise(
      Effect.gen(function* () {
        const memory = Memory.make(home);
        const store = memory.forProject(thread.projectId);
        yield* store.save(
          { kind: "decision", title: "Use a shared score", body: "Hidden until requested." },
          undefined,
          "You",
        );
        const services = yield* makeServices(
          home,
          [{ name: "probe", description: "Verify thread routing", parameters: {}, run: probe }],
          memory,
        );
        const prediction = Promise.withResolvers<string>();
        const turn = (sessionId?: string) =>
          services.run({
            thread,
            sessionId,
            ...(sessionId && {
              suggestion: { signal: AbortSignal.timeout(30_000), publish: prediction.resolve },
            }),
            prompt: "Run the probe",
            mode: sessionId ? "ask" : "review",
            effort: "high",
            model: "gpt-5.4",
            ask: approved,
            onTool: (event) => {
              if (event.type === "tool") messages.push({ kind: "tool", text: event.tool });
            },
            emit: (message) => {
              const last = messages.at(-1);
              if (last?.kind === "assistant" && message.kind === "assistant") {
                messages[messages.length - 1] = { ...last, text: last.text + message.text };
              } else messages.push(message);
            },
          });
        const session = yield* turn();
        expect(session).toBeTruthy();
        yield* store.save(
          { kind: "lesson", title: "Check the HUD", body: "Always test mobile." },
          undefined,
          "You",
        );
        expect(yield* turn(session)).toBe(session);
        expect(yield* Effect.promise(() => prediction.promise)).toBe(
          "Check the counter on mobile.",
        );
      }).pipe(Effect.scoped, Effect.timeout("50 seconds")),
    );
    expect(approved).toHaveBeenCalledOnce();
    expect(probe).toHaveBeenCalledWith(
      { threadId: thread.id, folder, projectId: thread.projectId, review: false },
      {},
    );
    expect(requests).toBe(5);
    expect(bodies[0]).toContain("Use a shared score");
    expect(bodies[0]).toContain("Review only.");
    expect(bodies[0]).not.toContain("Hidden until requested.");
    expect(bodies[3]).toContain("Check the HUD");
    expect(probe).toHaveBeenCalledOnce();
    expect(messages).toEqual([
      { kind: "tool", text: "probe" },
      { kind: "assistant", text: "Done" },
      { kind: "usage", text: "Turn usage", usage: { input: 2, cached: 0, written: 0, output: 2 } },
      { kind: "tool", text: "probe" },
      { kind: "assistant", text: "Done" },
      { kind: "usage", text: "Turn usage", usage: { input: 2, cached: 0, written: 0, output: 2 } },
    ]);
  },
);
