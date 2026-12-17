import { titleRequest } from "./Agent.ts";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectId, ThreadId } from "@rofoundry/contracts";
import { makeServices } from "../threads/Runtime.ts";
import * as Memory from "../projects/Memory.ts";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import * as Effect from "effect/Effect";
import { expect, it, vi, onTestFinished } from "vitest";

import { ClaudeError, generateText, run } from "./Claude.ts";
import type { AgentEvent, AgentInput } from "./Agent.ts";

const query = vi.hoisted(() => vi.fn<(params: { prompt: string; options: Options }) => unknown>());
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({ query }));
vi.mock("./CodexText.ts", () => ({ generateText: () => Effect.succeed("Codex session") }));
// The SDK mock never starts Claude. On Linux, pnpm keeps the CLI package out of the server's reach.
vi.mock("./Binaries.ts", async (original) => ({
  ...(await original<typeof import("./Binaries.ts")>()),
  binary: () => Promise.resolve("claude"),
}));
const result = {
  type: "result",
  subtype: "success",
  is_error: false,
  total_cost_usd: 0.125,
  usage: {
    input_tokens: 9,
    cache_read_input_tokens: 41,
    cache_creation_input_tokens: 3,
    output_tokens: 7,
  },
};
const token = "test-thread-credential";

function fixture(frames: (options: Options) => AsyncIterable<unknown>) {
  const events: AgentEvent[] = [];
  const controller = new AbortController();
  const close = vi.fn();
  const start = vi.fn(({ options }: { prompt: string; options: Options }) => ({
    close,
    async *[Symbol.asyncIterator]() {
      yield* frames(options);
    },
  }));
  query.mockImplementation(start);
  const input: AgentInput = {
    folder: "C:\\game folder",
    prompt: "change the game",
    mcp: { url: "http://127.0.0.1:1234/mcp", token },
    signal: controller.signal,
    onEvent: (event) => events.push(event),
    ask: async () => false,
  };
  return { input, controller, start, close, events };
}

it("runs a single tool-free text request with the supplied instructions", async () => {
  const { start } = fixture(async function* () {
    yield { ...result, result: "import bpy" };
  });
  expect(
    await Effect.runPromise(
      generateText("home", {
        instructions: "Write Python",
        input: "tree",
        model: "custom",
        effort: "high",
      }),
    ),
  ).toBe("import bpy");
  expect(start).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      prompt: "tree",
      options: expect.objectContaining({
        tools: [],
        systemPrompt: "Write Python",
        model: "custom",
        effort: "high",
      }),
    }),
  );
});

it.each([
  ["overloaded", "overloaded"],
  ["rate_limit", "limit"],
  ["model_not_found", "model"],
  ["billing_error", "billing"],
  ["server_error", "server"],
  ["authentication_failed", "authentication"],
  ["invalid_request", undefined],
] as const)("names the %s problem a failed text request reported", async (error, problem) => {
  const { close } = fixture(async function* () {
    yield { type: "assistant", error, message: { content: [{ type: "text", text: token }] } };
    yield { ...result, is_error: true, result: "API Error: " + token };
  });
  const failure = await Effect.runPromise(
    Effect.flip(generateText("home", { instructions: "Clean", input: "text" })),
  );
  expect(failure).toBeInstanceOf(ClaudeError);
  expect(failure.problem).toBe(problem);
  expect(failure.message).toBe("Claude could not generate text.");
  expect(JSON.stringify(failure)).not.toContain(token);
  expect(close).toHaveBeenCalledOnce();
});

it("reports the tokens and cost of a text request when the caller asks for usage", async () => {
  fixture(async function* () {
    yield { ...result, result: "Hello there." };
  });
  const onUsage = vi.fn();
  expect(
    await Effect.runPromise(
      generateText("home", { instructions: "Clean", input: "hello there", onUsage }),
    ),
  ).toBe("Hello there.");
  expect(onUsage).toHaveBeenCalledExactlyOnceWith({ tokens: 60, usd: 0.125 });
});

it("names the conversation separately without tools, credentials in the prompt or a saved session", async () => {
  const { start, close } = fixture(async function* () {
    yield { ...result, result: "Counter speed " + token };
  });
  vi.stubEnv("ANTHROPIC_API_KEY", token);
  try {
    const title = await Effect.runPromise(
      generateText("home", titleRequest("Counter", "Speed up " + token)),
    );
    expect(title).toBe("Counter speed [redacted]");
    const request = start.mock.calls[0]?.[0];
    expect(request).toMatchObject({
      prompt: JSON.stringify({ project: "Counter", message: "Speed up [redacted]" }),
      options: {
        cwd: "home",
        model: "claude-haiku-5-5",
        maxTurns: 1,
        persistSession: false,
        tools: [],
        permissionMode: "dontAsk",
        strictMcpConfig: true,
        settingSources: [],
        settings: { disableClaudeAiConnectors: true, disableAllHooks: true },
      },
    });
    expect(request?.options.mcpServers).toEqual({});
    expect(request?.options.resume).toBeUndefined();
    expect(close).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("sends the title request only to the chosen provider and model", async () => {
  const { start } = fixture(async function* () {
    yield { ...result, result: "Claude session" };
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const services = yield* makeServices("home", []);
      expect(yield* services.generateTitle("codex", "Game", "Codex task")).toBe("Codex session");
      expect(start).not.toHaveBeenCalled();
      expect(
        yield* services.generateTitle("claude", "Game", "Claude task", "custom-claude", "medium"),
      ).toBe("Claude session");
      expect(start.mock.calls[0]?.[0].options.model).toBe("custom-claude");
      expect(start.mock.calls[0]?.[0].options.effort).toBe("medium");
      expect(start.mock.calls[0]?.[0].prompt).toBe(
        JSON.stringify({ project: "Game", message: "Claude task" }),
      );
    }).pipe(Effect.scoped),
  );
});

it("interrupting title generation cancels the SDK and closes its stream", async () => {
  const started = Promise.withResolvers<AbortSignal>();
  const { close } = fixture(async function* ({ abortController }) {
    const signal = abortController!.signal;
    started.resolve(signal);
    await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
    yield result;
  });
  const controller = new AbortController();
  const running = Effect.runPromise(generateText("home", titleRequest("Counter", "Speed up")), {
    signal: controller.signal,
  });
  const sdk = await started.promise;
  controller.abort();
  await expect(running).rejects.toBeDefined();
  expect(sdk.aborted).toBe(true);
  expect(close).toHaveBeenCalledOnce();
});

it("resumes in the worktree and reports successful edits once in result order", async () => {
  const { input, start, events, close } = fixture(async function* () {
    yield { type: "system", subtype: "init", session_id: "session" };
    yield {
      type: "assistant",
      message: {
        content: [
          { type: "text", text: "editing " + token },
          {
            type: "tool_use",
            id: "a",
            name: "Write",
            input: { file_path: "a.ts", content: token },
          },
          { type: "tool_use", id: "b", name: "Edit", input: { file_path: "b.ts" } },
        ],
      },
    };
    yield {
      type: "user",
      message: {
        content: [
          { type: "tool_result", tool_use_id: "b", content: token },
          { type: "tool_result", tool_use_id: "a", is_error: true },
          { type: "tool_result", tool_use_id: "b" },
        ],
      },
    };
    yield { ...result, result: token };
  });
  await Effect.runPromise(
    run({ ...input, model: "claude-opus-5-5", sessionId: "session", prompt: "edit " + token }),
  );
  expect(start.mock.calls[0]?.[0]).toMatchObject({
    prompt: "edit [redacted]",
    options: {
      cwd: input.folder,
      resume: "session",
      model: "claude-opus-5-5",
      permissionMode: "default",
      strictMcpConfig: true,
      settingSources: [],
      mcpServersDelivery: "initialize",
      mcpServers: {
        rofoundry: {
          type: "http",
          url: input.mcp.url,
          headers: { Authorization: "Bearer " + token },
        },
      },
    },
  });
  expect(events).toEqual([
    { type: "session", sessionId: "session" },
    { type: "text", text: "editing [redacted]" },
    { type: "tool", tool: "Write", id: "a", detail: "a.ts" },
    { type: "tool", tool: "Edit", id: "b", detail: "b.ts" },
    { type: "file", path: "b.ts", id: "b" },
    { type: "toolCompleted", id: "b" },
    { type: "toolCompleted", id: "a" },
    { type: "toolCompleted", id: "b" },
    { type: "usage", usage: { input: 9, cached: 41, written: 3, output: 7, usd: 0.125 } },
  ]);
  expect(close).toHaveBeenCalledOnce();
});

it("approves only the requested call and denies foreign MCP tools and failed approvals", async () => {
  const decisions: unknown[] = [];
  const { input } = fixture(async function* ({ canUseTool }) {
    if (!canUseTool) throw Error();
    const tools = ["Bash", "Edit", "mcp__rofoundry__build", "mcp__other__build"];
    decisions.push(
      ...(await Promise.all(
        tools.map(async (tool) => {
          const decision = await canUseTool(
            tool,
            { command: "check " + token },
            { signal: input.signal, requestId: tool, toolUseID: tool },
          );
          return decision?.behavior;
        }),
      )),
    );
    yield result;
  });
  const ask = vi
    .fn<AgentInput["ask"]>()
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false)
    .mockRejectedValueOnce(Error());
  await Effect.runPromise(run({ ...input, ask }));
  expect(ask).toHaveBeenCalledTimes(3);
  expect(ask.mock.calls[0]?.[0]).toEqual({ tool: "Bash", description: "check [redacted]" });
  expect(decisions).toEqual(["allow", "deny", "deny", "deny"]);
});

it("does not report a session on initialization alone", async () => {
  const { input, events } = fixture(async function* () {
    yield { type: "system", subtype: "init", session_id: "unaccepted" };
  });
  await expect(Effect.runPromise(run(input))).rejects.toThrow();
  expect(events).toEqual([]);
});

it("cancels a pending approval and ignores late events", async () => {
  const decisions: unknown[] = [];
  const { input, controller, close, events } = fixture(async function* ({
    canUseTool,
    abortController,
  }) {
    if (!canUseTool) throw Error();
    const answer = await canUseTool(
      "Edit",
      {},
      { signal: new AbortController().signal, requestId: "req", toolUseID: "edit" },
    );
    decisions.push(answer?.behavior, abortController?.signal.aborted);
    yield result;
  });
  const ask = () => {
    controller.abort();
    return new Promise<boolean>(() => {});
  };
  const error = await Effect.runPromise(Effect.flip(run({ ...input, ask })));
  expect(error.reason).toBe("cancelled");
  expect(decisions).toEqual(["deny", true]);
  expect(events).toEqual([]);
  expect(close).toHaveBeenCalledOnce();
});

it("refuses a remote credential destination and an already cancelled turn before launch", async () => {
  const { input, controller, start } = fixture(async function* () {
    yield result;
  });
  const failure = (turn: AgentInput) => Effect.runPromise(Effect.flip(run(turn)));
  expect((await failure({ ...input, mcp: { url: "http://example.org", token } })).reason).toBe(
    "gateway",
  );
  controller.abort();
  expect((await failure(input)).reason).toBe("cancelled");
  expect(start).not.toHaveBeenCalled();
});

it.each([
  ["sdk", []],
  ["authentication", [{ type: "assistant", error: "authentication_failed" }]],
  ["turn", [{ ...result, is_error: true, result: token }]],
  ["sdk", [new Error(token)]],
] as const)("returns a sanitized %s failure and closes the stream", async (reason, frames) => {
  const { input, close } = fixture(async function* () {
    for (const frame of frames) {
      if (frame instanceof Error) throw frame;
      yield frame;
    }
  });
  const failure = await Effect.runPromise(Effect.flip(run(input)));
  expect(failure).toBeInstanceOf(ClaudeError);
  expect(failure.reason).toBe(reason);
  expect(JSON.stringify(failure)).not.toContain(token);
  expect(close).toHaveBeenCalledOnce();
});

it("streams a text block once and holds the longest credential prefix across chunks", async () => {
  const { input, start, events } = fixture(async function* () {
    for (const text of ["First " + token.slice(0, 4), token.slice(4) + " done"]) {
      yield {
        type: "stream_event",
        event: { type: "content_block_delta", index: 1, delta: { type: "text_delta", text } },
      };
    }
    yield { type: "stream_event", event: { type: "content_block_stop", index: 1 } };
    yield {
      type: "assistant",
      message: { content: [{ type: "text", text: "First " + token + " done" }] },
    };
    yield result;
  });
  await Effect.runPromise(run({ ...input, effort: "high", fast: true }));
  expect(start.mock.calls[0]?.[0].options).toMatchObject({
    includePartialMessages: true,
    effort: "high",
    settings: { fastMode: true },
  });
  expect(events).toEqual([
    { type: "text", text: "First " },
    { type: "text", text: "[redacted] done" },
    { type: "usage", usage: { input: 9, cached: 41, written: 3, output: 7, usd: 0.125 } },
  ]);
});

it("tells Claude the project memory index and who sent an agent message", async () => {
  const home = await mkdtemp(join(tmpdir(), "rofoundry-claude-"));
  onTestFinished(() => rm(home, { recursive: true, force: true, maxRetries: 3 }));
  const projectId = ProjectId.make(randomUUID());
  const memory = Memory.make(home);
  const senderThreadId = ThreadId.make(randomUUID());
  const { start } = fixture(async function* () {
    yield result;
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const services = yield* makeServices(home, [], memory);
      yield* memory
        .forProject(projectId)
        .save(
          { title: "Show the streak", body: "Private detail.", kind: "lesson" },
          undefined,
          "You",
        );
      yield* services.run({
        thread: {
          defaultModel: null,
          id: ThreadId.make(randomUUID()),
          projectId,
          title: "Recipient",
          provider: "claude",
          folder: home,
          branch: "test",
          baseCommit: "test",
          createdAt: "",
        },
        sessionId: undefined,
        senderThreadId,
        prompt: "Inspect the score.",
        mode: "ask",
        ask: async () => true,
        emit: () => {},
        onTool: () => {},
      });
    }).pipe(Effect.scoped),
  );
  const params = start.mock.calls[0]![0];
  expect(params.prompt).toContain("Show the streak");
  expect(params.prompt).not.toContain("Private detail.");
  expect(params.prompt).toContain(senderThreadId);
  expect(params.prompt).not.toContain("User request:");
  expect(params.prompt).toContain("Inspect the score.");
});

for (const resume of [false, true]) {
  it.each([
    ["acceptEdits", "acceptEdits"],
    ["full", "bypassPermissions"],
    ["auto", "auto"],
  ] as const)(
    `${resume ? "resume" : "start"} applies %s on Claude turns`,
    async (mode, permissionMode) => {
      const { input, start } = fixture(async function* (options) {
        const request = { signal: input.signal, requestId: "a", toolUseID: "a" };
        if (mode === "full") expect(options.canUseTool).toBeUndefined();
        else {
          const decide = (tool: string) => options.canUseTool?.(tool, { command: "run" }, request);
          expect((await decide("Bash"))?.behavior).toBe("deny");
          expect((await decide("mcp__other__build"))?.behavior).toBe("deny");
        }

        yield result;
      });
      const ask = vi.fn(async () => false);
      await Effect.runPromise(
        run({ ...input, ask, mode, effort: "max", ...(resume && { sessionId: "session" }) }),
      );
      const options = start.mock.calls[0]![0].options;
      expect(options).toMatchObject({
        permissionMode,
        effort: "max",
        strictMcpConfig: true,
      });
      expect(!!options.allowDangerouslySkipPermissions).toBe(mode === "full");
      expect(!!options.askWhenAutoModeCannotCheck).toBe(mode === "auto");
      expect(options.resume).toBe(resume ? "session" : undefined);
      expect(
        typeof options.settings === "object" ? options.settings.permissions?.ask : undefined,
      ).toEqual(mode === "acceptEdits" ? ["Bash", "mcp__rofoundry__*"] : undefined);
      expect(ask).toHaveBeenCalledTimes(mode === "full" ? 0 : 1);
    },
  );
}

it("filters Codex-only effort on Claude turns and title requests", async () => {
  const { input, start } = fixture(async function* () {
    yield { ...result, result: "Title" };
  });
  await Effect.runPromise(run({ ...input, effort: "ultra" }));
  await Effect.runPromise(
    generateText("home", titleRequest("Game", "Task", "custom", "persistent")),
  );
  await Effect.runPromise(generateText("home", titleRequest("Game", "Task", "custom", "xhigh")));
  expect(start.mock.calls.map(([request]) => request.options.effort)).toEqual([
    undefined,
    undefined,
    "xhigh",
  ]);
});

it("finishes before the Claude suggestion and keeps it out of the transcript", async () => {
  const ready = Promise.withResolvers<void>();
  const { input, events, close, start } = fixture(async function* () {
    yield { type: "prompt_suggestion", suggestion: "Too soon" };
    yield result;
    await ready.promise;
    yield { type: "prompt_suggestion", suggestion: "Test " + token };
  });
  const publish = vi.fn();
  const turn = new AbortController();
  await Effect.runPromise(
    run({ ...input, signal: turn.signal, suggestion: { signal: input.signal, publish } }),
  );
  expect(start.mock.calls[0]?.[0].options.promptSuggestions).toBe(true);
  expect(publish).not.toHaveBeenCalled();
  turn.abort();
  ready.resolve();
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(publish).toHaveBeenCalledExactlyOnceWith("Test [redacted]");
  expect(events.map((e) => e.type)).toEqual(["usage"]);
});

it("closes Claude at the result when suggestions are disabled", async () => {
  const next = vi.fn();
  const { input, start, close } = fixture(async function* () {
    yield result;
    next();
  });
  await Effect.runPromise(run(input));
  expect(start.mock.calls[0]?.[0].options.promptSuggestions).toBe(false);
  expect(next).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});

it("bounds the wait for a missing Claude suggestion", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { input, close } = fixture(async function* ({ abortController }) {
    yield result;
    await new Promise<void>((resolve) =>
      abortController!.signal.addEventListener("abort", () => resolve()),
    );
    yield { type: "prompt_suggestion", suggestion: "Too late" };
  });
  const publish = vi.fn();
  await Effect.runPromise(run({ ...input, suggestion: { signal: input.signal, publish } }));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(close).toHaveBeenCalledOnce();
  expect(publish).not.toHaveBeenCalled();
});
