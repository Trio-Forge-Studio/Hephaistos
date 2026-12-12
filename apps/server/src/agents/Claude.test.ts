import type { Options } from "@anthropic-ai/claude-agent-sdk";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vitest";

import { ClaudeError, run } from "./Claude.ts";
import type { AgentEvent, AgentInput } from "./Agent.ts";

const query = vi.hoisted(() => vi.fn<(params: { prompt: string; options: Options }) => unknown>());
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({ query }));
const result = { type: "result", subtype: "success", is_error: false, total_cost_usd: 0.125 };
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
        hephaistos: {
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
    { type: "cost", usd: 0.125 },
  ]);
  expect(close).toHaveBeenCalledOnce();
});

it("approves only the requested call and denies foreign MCP tools and failed approvals", async () => {
  const decisions: unknown[] = [];
  const { input } = fixture(async function* ({ canUseTool }) {
    if (!canUseTool) throw Error();
    const tools = ["Bash", "Edit", "mcp__hephaistos__build", "mcp__other__build"];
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

it("streams a text block once and redacts a credential across chunks", async () => {
  const { input, start, events } = fixture(async function* () {
    for (const text of ["First " + token.slice(0, 5), token.slice(5) + " done"]) {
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
    { type: "cost", usd: 0.125 },
  ]);
});
