import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import type { PermissionMode } from "@rofoundry/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { type AgentInput, output, runWithSuggestion, TextProblem, validGateway } from "./Agent.ts";
import { binary, environment } from "./Binaries.ts";
import { RuntimeError } from "../toolchain/Runtime.ts";

export class CodexError extends Schema.TaggedError<CodexError>()("CodexError", {
  message: Schema.String,
  problem: Schema.optional(TextProblem),
}) {}
const failure = (message: string) => new CodexError({ message });
const object = Schema.Record(Schema.String, Schema.Unknown);
const isObject = Schema.is(object);
const record = (value: unknown) => (isObject(value) ? value : {});
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(object));
const tools = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      name: Schema.String,
      description: Schema.String,
      inputSchema: object,
    }),
  ),
);
const tokenCount = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const isUsage = Schema.is(
  Schema.Struct({
    total: Schema.Struct({ totalTokens: tokenCount }),
    last: Schema.Struct({
      inputTokens: tokenCount,
      cachedInputTokens: tokenCount,
      cacheWriteInputTokens: Schema.optionalKey(tokenCount),
      outputTokens: tokenCount,
    }),
  }),
);
const content = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Union([
      Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }),
      Schema.Struct({
        type: Schema.Literal("image"),
        mimeType: Schema.Literal("image/png"),
        data: Schema.String,
      }),
    ]),
  ),
);

async function gateway(input: AgentInput, signal: AbortSignal, method: string, params?: unknown) {
  const response = await fetch(input.mcp.url, {
    method: "POST",
    signal,
    redirect: "error",
    headers: { "content-type": "application/json", authorization: "Bearer " + input.mcp.token },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!response.ok) throw failure("The thread tool gateway is unavailable.");
  return record(decode(await response.text()).result);
}

const supervised = {
  approvalPolicy: "untrusted",
  approvalsReviewer: "user",
  sandbox: "read-only",
} as const;
const policies = {
  ask: supervised,
  acceptEdits: { ...supervised, sandbox: "workspace-write" },
  auto: { ...supervised, approvalsReviewer: "auto_review" },
  full: { approvalPolicy: "never", approvalsReviewer: "user", sandbox: "danger-full-access" },
} as const satisfies Record<PermissionMode, unknown>;
const sandboxTypes = {
  "read-only": "readOnly",
  "workspace-write": "workspaceWrite",
  "danger-full-access": "dangerFullAccess",
};

export async function exchange(
  input: AgentInput,
  signal: AbortSignal,
  lines: AsyncIterable<string>,
  send: (message: unknown) => void,
  complete?: () => void,
) {
  if (!validGateway(input.mcp)) throw failure("Invalid local tool gateway.");
  const catalog = tools((await gateway(input, signal, "tools/list")).tools);
  const { clean, text, flush } = output(input, [process.env.OPENAI_API_KEY]);
  const streamed = new Set<string>();
  const full = input.mode === "full";
  let policy = policies[input.mode ?? "ask"];
  let threadId: string | undefined;
  let turnId: string | undefined;
  const usage = { input: 0, cached: 0, written: 0, output: 0 };
  let lastTotal = 0;
  const changes = new Map<string, string>();
  const emit = input.onEvent;
  let sampling = false;
  let servers: string[] = [];
  function openSession() {
    send({
      id: 2,
      method: input.sessionId ? "thread/resume" : "thread/start",
      params: {
        cwd: input.folder,
        config: Object.fromEntries(
          servers.map((name) => ["mcp_servers." + name + ".enabled", false]),
        ),
        model: input.model,
        ...policy,
        developerInstructions:
          "Read AGENTS.md. Use the provided build and studio tools to verify game changes. Request staging publication only when explicitly asked.",
        ...(input.sessionId
          ? { threadId: input.sessionId }
          : { dynamicTools: catalog.map((tool) => ({ ...tool, type: "function" })) }),
      },
    });
  }
  send({
    id: 1,
    method: "initialize",
    params: {
      clientInfo: { name: "rofoundry", title: "Rofoundry", version: "0.0.0" },
      capabilities: { experimentalApi: true },
    },
  });
  for await (const line of lines) {
    signal.throwIfAborted();
    const { id, method, result, error, params } = decode(line);
    const p = record(params);
    const response = record(result);
    if (sampling) {
      if (method && id !== undefined)
        send({ id, error: { code: -32601, message: "Unsupported request" } });
      if (method || id !== 6) continue;
      if (!error && response.sourceTurnId === turnId && typeof response.text === "string")
        input.suggestion?.publish(clean(response.text));
      return;
    }
    if (!method) {
      if (error && id === 2 && policy === policies.auto) {
        policy = supervised;
        openSession();
        continue;
      }
      if (error)
        throw failure(
          id === 2
            ? "Codex could not open this session. Check your account and model."
            : "Codex rejected the request. Check your account and model.",
        );
      if (id === 1) {
        send({ method: "initialized" });
        send({ id: 4, method: "config/read", params: { cwd: input.folder } });
      } else if (id === 4) {
        servers = Object.keys(record(record(response.config).mcp_servers));
        openSession();
      } else if (id === 2) {
        const session = record(response.thread).id;
        if (
          typeof session !== "string" ||
          !session ||
          (input.sessionId && session !== input.sessionId)
        )
          throw failure("Codex returned an unexpected session.");
        const sandbox = record(response.sandbox).type;
        const applied = (expected: typeof policy) =>
          response.approvalPolicy === expected.approvalPolicy &&
          response.approvalsReviewer === expected.approvalsReviewer &&
          sandbox === sandboxTypes[expected.sandbox];
        if (!applied(policy) && (full || !applied(supervised)))
          throw failure("Codex did not apply the requested permissions.");
        threadId = session;
        send({ id: 5, method: "mcpServerStatus/list", params: { threadId } });
      } else if (id === 5 && threadId) {
        if (
          !Array.isArray(response.data) ||
          response.nextCursor ||
          response.data.some((item) => record(item).runtimeStatus !== "disabled")
        )
          throw failure("Could not isolate Codex from other MCP servers.");
        send({
          id: 3,
          method: "turn/start",
          params: {
            threadId,
            input: [{ type: "text", text: clean(input.prompt), text_elements: [] }],
            model: input.model,
            effort: input.effort,
            serviceTier: input.fast ? "priority" : null,
          },
        });
      } else if (id === 3) {
        const turn = record(response.turn).id;
        if (!threadId || typeof turn !== "string" || !turn)
          throw failure("Codex did not start a turn.");
        turnId = turn;
        emit({ type: "session", sessionId: threadId });
      }
      continue;
    }
    const ours =
      !!threadId &&
      p.threadId === threadId &&
      !!turnId &&
      (p.turnId ?? record(p.turn).id) === turnId;
    if (id !== undefined) {
      if (!ours) {
        send({ id, error: { code: -32602, message: "Unknown turn" } });
        continue;
      }
      if (method === "item/tool/call") {
        const name = p.tool;
        const allowed =
          typeof name === "string" &&
          catalog.some((t) => t.name === name) &&
          (full ||
            (await input.ask(
              { tool: name, description: clean(JSON.stringify(p.arguments ?? {}, null, 2)) },
              signal,
            )));
        signal.throwIfAborted();
        if (!allowed) {
          send({
            id,
            result: {
              success: false,
              contentItems: [{ type: "inputText", text: "Permission denied." }],
            },
          });
          continue;
        }
        const call = await gateway(input, signal, "tools/call", {
          name,
          arguments: p.arguments ?? {},
        });
        if (!call.content) {
          send({
            id,
            result: {
              success: false,
              contentItems: [{ type: "inputText", text: "The tool rejected these arguments." }],
            },
          });
          continue;
        }
        const contentItems = content(call.content).map((part) =>
          part.type === "text"
            ? { type: "inputText", text: part.text }
            : { type: "inputImage", imageUrl: "data:image/png;base64," + part.data },
        );
        send({ id, result: { success: !call.isError, contentItems } });
      } else if (
        method === "item/commandExecution/requestApproval" ||
        method === "item/fileChange/requestApproval"
      ) {
        const command = method === "item/commandExecution/requestApproval";
        const description = command
          ? p.command
          : p.grantRoot
            ? undefined
            : changes.get(String(p.itemId));
        const allow =
          typeof description === "string" &&
          !!description &&
          (full ||
            (await input.ask(
              { tool: command ? "Run command" : "Apply changes", description: clean(description) },
              signal,
            )));
        signal.throwIfAborted();
        send({ id, result: { decision: allow ? "accept" : "decline" } });
      } else send({ id, error: { code: -32601, message: "Unsupported permission request" } });
      continue;
    }
    if (!ours) continue;
    if (method === "thread/tokenUsage/updated" && isUsage(p.tokenUsage)) {
      const { total, last } = p.tokenUsage;
      const written = last.cacheWriteInputTokens ?? 0;
      const fresh = last.inputTokens - last.cachedInputTokens - written;
      if (total.totalTokens <= lastTotal || fresh < 0) continue;
      lastTotal = total.totalTokens;
      usage.input += fresh;
      usage.written += written;
      usage.cached += last.cachedInputTokens;
      usage.output += last.outputTokens;
      continue;
    }
    const item = record(p.item);
    if (
      method === "item/agentMessage/delta" &&
      typeof p.delta === "string" &&
      typeof p.itemId === "string"
    ) {
      streamed.add(p.itemId);
      text(p.delta);
    } else if (method === "item/started" && typeof item.id === "string") {
      if (item.type === "fileChange")
        changes.set(item.id, JSON.stringify(item.changes ?? [], null, 2));
      const tool =
        item.type === "commandExecution"
          ? "Run command"
          : item.type === "fileChange"
            ? "Edit files"
            : item.type === "dynamicToolCall"
              ? item.tool
              : undefined;
      const detail = typeof item.command === "string" ? item.command : changes.get(item.id);
      if (typeof tool === "string")
        emit({
          type: "tool",
          tool: clean(tool),
          id: item.id,
          ...(detail ? { detail: clean(detail).slice(0, 4000) } : {}),
        });
    } else if (method === "item/completed" && typeof item.id === "string") {
      if (item.type === "agentMessage" && !streamed.has(item.id) && typeof item.text === "string")
        text(item.text);
      flush();
      if (
        item.type === "fileChange" &&
        item.status === "completed" &&
        Array.isArray(item.changes)
      ) {
        for (const entry of item.changes) {
          const path = record(entry).path;
          if (typeof path === "string") emit({ type: "file", path: clean(path), id: item.id });
        }
      }
      if (
        item.type === "fileChange" ||
        item.type === "commandExecution" ||
        item.type === "dynamicToolCall"
      )
        emit({ type: "toolCompleted", id: item.id });
    } else if (method === "turn/completed") {
      input.onSettled?.();
      flush();
      if (lastTotal > 0) emit({ type: "usage", usage });
      if (record(p.turn).status !== "completed") throw failure("Codex did not complete this turn.");
      if (!input.suggestion) return;
      sampling = true;
      complete?.();
      send({
        id: 6,
        method: "thread/sample",
        params: {
          threadId,
          expectedTurnId: turnId,
          disableMcp: true,
          effort: "low",
          prompt:
            "Predict the user's next message in their language. Return only that message in under 20 words. Use no tools. Return nothing if the next step is unclear.",
        },
      });
    }
  }
  if (sampling) return;
  throw failure("Codex disconnected before the turn finished.");
}

export const run = (input: AgentInput) =>
  Effect.tryPromise({
    try: runWithSuggestion(input, async (turn, complete) => {
      const lifetime = new AbortController();
      const signal = AbortSignal.any([turn, lifetime.signal]);
      signal.throwIfAborted();
      const child = spawn(
        await binary("codex", signal),
        [
          "app-server",
          "--stdio",
          "-c",
          "features.hooks=false",
          "-c",
          "features.apps=false",
          "-c",
          "features.plugins=false",
          "-c",
          "features.multi_agent=false",
          "-c",
          'shell_environment_policy.exclude=["OPENAI_API_KEY"]',
        ],
        {
          cwd: homedir(),
          env: environment("codex"),
          windowsHide: true,
          stdio: ["pipe", "pipe", "ignore"],
          signal,
        },
      );
      const lines = createInterface({ input: child.stdout });
      const stop = () => {
        lines.close();
        lifetime.abort();
      };
      const startup = setTimeout(stop, 45000);
      child.on("error", stop);
      const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
      child.stdin.on("error", stop);
      try {
        await exchange(
          input,
          signal,
          lines,
          (message) => {
            if (record(message).method === "turn/start") clearTimeout(startup);
            child.stdin.write(JSON.stringify(message) + "\n");
          },
          complete,
        );
        child.stdin.end();
        const terminate = setTimeout(stop, 5000);
        try {
          await closed;
        } finally {
          clearTimeout(terminate);
        }
      } finally {
        clearTimeout(startup);
        stop();
      }
    }),
    catch: (cause) =>
      cause instanceof CodexError
        ? cause
        : failure(
            input.signal.aborted
              ? "Codex turn cancelled."
              : cause instanceof RuntimeError
                ? cause.message
                : "Codex could not start or stream a response.",
          ),
  });
