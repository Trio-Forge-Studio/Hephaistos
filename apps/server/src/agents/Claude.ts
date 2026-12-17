import type {
  CanUseTool,
  Options,
  SDKAssistantMessageError,
  SDKMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { PermissionMode, ReasoningEffort } from "@rofoundry/contracts";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import {
  type AgentInput,
  output,
  redactor,
  claudeCredentials,
  runWithSuggestion,
  TextProblem,
  type TextRequest,
  validGateway,
} from "./Agent.ts";
import { binary, claudeEnvironment } from "./Binaries.ts";
import { RuntimeError } from "../toolchain/Runtime.ts";

export class ClaudeError extends Schema.TaggedError<ClaudeError>()("ClaudeError", {
  reason: Schema.Literals(["cancelled", "gateway", "authentication", "turn", "sdk"]),
  message: Schema.String,
  problem: Schema.optional(TextProblem),
}) {}

const problems: Partial<Record<SDKAssistantMessageError, TextProblem>> = {
  authentication_failed: "authentication",
  rate_limit: "limit",
  overloaded: "overloaded",
  model_not_found: "model",
  billing_error: "billing",
  server_error: "server",
};

const supportsEffort = Schema.is(Schema.Literals(["low", "medium", "high", "xhigh", "max"]));
const reasoning = (effort?: ReasoningEffort) => (supportsEffort(effort) ? { effort } : {});

const supervised = {
  permissionMode: "default",
  ask: ["Bash", "Write", "Edit", "mcp__rofoundry__*"],
} as const;
const policies = {
  ask: supervised,
  acceptEdits: { permissionMode: "acceptEdits", ask: ["Bash", "mcp__rofoundry__*"] },
  auto: { permissionMode: "auto", ask: [] },
  full: { permissionMode: "bypassPermissions", ask: [] },
} satisfies Record<
  PermissionMode,
  { permissionMode: Options["permissionMode"]; ask: readonly string[] }
>;

const textFailure = "Claude could not generate text.";

export const generateText = (
  cwd: string,
  { instructions, input, model = "claude-haiku-5-5", effort, onUsage }: TextRequest,
) =>
  Effect.tryPromise({
    try: async (signal) => {
      const { query } = await import("@anthropic-ai/claude-agent-sdk");
      const pathToClaudeCodeExecutable = await binary("claude", signal);
      signal.throwIfAborted();
      const clean = redactor(claudeCredentials());
      const abortController = new AbortController();
      const stream = query({
        prompt: clean(input),
        options: {
          cwd,
          pathToClaudeCodeExecutable,
          env: claudeEnvironment(),
          abortController,
          model,
          ...reasoning(effort),
          maxTurns: 1,
          persistSession: false,
          permissionMode: "dontAsk",
          settingSources: [],
          settings: { disableClaudeAiConnectors: true, disableAllHooks: true },
          tools: [],
          strictMcpConfig: true,
          mcpServers: {},
          systemPrompt: instructions,
        },
      });
      const cancel = () => abortController.abort();
      signal.addEventListener("abort", cancel, { once: true });
      let problem: TextProblem | undefined;
      try {
        for await (const frame of stream) {
          if (frame.type === "assistant" && frame.error) problem = problems[frame.error];
          if (frame.type !== "result") continue;
          const { usage } = frame;
          onUsage?.({
            tokens:
              usage.input_tokens +
              (usage.cache_read_input_tokens ?? 0) +
              (usage.cache_creation_input_tokens ?? 0) +
              usage.output_tokens,
            usd: frame.total_cost_usd,
          });
          if (frame.subtype === "success" && !frame.is_error) return clean(frame.result);
          break;
        }
        throw new ClaudeError({ reason: "sdk", message: textFailure, problem });
      } finally {
        signal.removeEventListener("abort", cancel);
        stream.close();
      }
    },
    catch: (cause) =>
      cause instanceof ClaudeError
        ? cause
        : new ClaudeError({
            reason: "sdk",
            message: cause instanceof RuntimeError ? cause.message : textFailure,
          }),
  });

function permissions(
  input: AgentInput,
  signal: AbortSignal,
  clean: (value: string) => string,
): CanUseTool {
  return async (tool, args, request) => {
    const pending = AbortSignal.any([signal, request.signal]);
    const deny = { behavior: "deny", message: "Permission denied." } as const;
    if (
      pending.aborted ||
      (request.mcpServer && request.mcpServer.name !== "rofoundry") ||
      (tool.startsWith("mcp__") && !tool.startsWith("mcp__rofoundry__"))
    )
      return deny;
    const target =
      tool.startsWith("mcp__rofoundry__") && Object.keys(args).length
        ? JSON.stringify(args, null, 2)
        : (args.command ?? args.file_path ?? args.path);
    const description =
      typeof target === "string" ? target : (request.title ?? request.description ?? tool);
    const cancelled = Promise.withResolvers<boolean>();
    const cancel = () => cancelled.resolve(false);
    pending.addEventListener("abort", cancel, { once: true });
    try {
      const answer = input.ask({ tool: clean(tool), description: clean(description) }, pending);
      return (await Promise.race([answer, cancelled.promise])) && !pending.aborted
        ? { behavior: "allow" }
        : deny;
    } catch {
      return deny;
    } finally {
      pending.removeEventListener("abort", cancel);
    }
  };
}

function events(emit: AgentInput["onEvent"], { clean, text, flush }: ReturnType<typeof output>) {
  let streamed = "";
  let session: string | undefined;
  const edits = new Map<string, string>();
  return (frame: SDKMessage) => {
    if (
      session &&
      (frame.type === "stream_event" ||
        (frame.type === "assistant" && !frame.error) ||
        (frame.type === "result" && frame.subtype === "success" && !frame.is_error))
    ) {
      emit({ type: "session", sessionId: session });
      session = undefined;
    }
    switch (frame.type) {
      case "system":
        if (frame.subtype === "init") session = clean(frame.session_id);
        break;
      case "stream_event": {
        const event = frame.event;
        if (event.type === "message_start") streamed = "";
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          streamed += event.delta.text;
          text(event.delta.text);
        }
        if (event.type === "content_block_stop") flush();
        break;
      }
      case "assistant":
        if (frame.error) {
          if (frame.error === "authentication_failed") {
            throw new ClaudeError({ reason: "authentication", message: "Sign in to Claude Code." });
          }
          break;
        }
        for (const block of frame.message.content) {
          if (block.type === "text") {
            if (streamed.startsWith(block.text)) streamed = streamed.slice(block.text.length);
            else emit({ type: "text", text: clean(block.text) });
          }
          if (block.type !== "tool_use") continue;
          const args = Predicate.isObject(block.input) ? block.input : {};
          const detail =
            block.name === "ToolSearch"
              ? args.query
              : block.name === "Glob" || block.name === "Grep"
                ? args.pattern
                : (args.command ?? args.file_path);
          emit({
            type: "tool",
            tool: clean(block.name),
            id: clean(block.id),
            ...(typeof detail === "string" ? { detail: clean(detail).slice(0, 4000) } : {}),
          });
          if (
            (block.name === "Write" || block.name === "Edit") &&
            typeof args.file_path === "string"
          ) {
            edits.set(block.id, args.file_path);
          }
        }
        break;
      case "user":
        if (typeof frame.message.content === "string") break;
        for (const block of frame.message.content) {
          if (block.type !== "tool_result") continue;
          const path = edits.get(block.tool_use_id);
          edits.delete(block.tool_use_id);
          if (path && !block.is_error)
            emit({ type: "file", path: clean(path), id: clean(block.tool_use_id) });
          emit({ type: "toolCompleted", id: clean(block.tool_use_id) });
        }
        break;
      case "result":
        flush();
        emit({
          type: "usage",
          usage: {
            input: frame.usage.input_tokens,
            cached: frame.usage.cache_read_input_tokens ?? 0,
            written: frame.usage.cache_creation_input_tokens ?? 0,
            output: frame.usage.output_tokens,
            usd: frame.total_cost_usd,
          },
        });
        if (frame.subtype !== "success" || frame.is_error) {
          throw new ClaudeError({
            reason: "turn",
            message: "Claude could not complete this turn.",
          });
        }
        break;
    }
  };
}

export const run = (input: AgentInput) =>
  Effect.tryPromise({
    try: runWithSuggestion(input, async (signal, complete) => {
      signal.throwIfAborted();
      const { url, token } = input.mcp;
      if (!validGateway(input.mcp)) {
        throw new ClaudeError({ reason: "gateway", message: "Invalid local tool gateway." });
      }
      const { query } = await import("@anthropic-ai/claude-agent-sdk");
      const pathToClaudeCodeExecutable = await binary("claude", signal);
      signal.throwIfAborted();
      const streamOutput = output(input, claudeCredentials());
      const { clean } = streamOutput;
      const abortController = new AbortController();
      const cancel = () => abortController.abort();
      signal.addEventListener("abort", cancel, { once: true });
      const { permissionMode, ask } = policies[input.mode ?? "ask"];
      const consume = events(input.onEvent, streamOutput);
      try {
        const stream = query({
          prompt: clean(input.prompt),
          options: {
            cwd: input.folder,
            pathToClaudeCodeExecutable,
            env: claudeEnvironment(),
            ...(input.model ? { model: input.model } : {}),
            ...(input.sessionId === undefined ? {} : { resume: input.sessionId }),
            abortController,
            includePartialMessages: true,
            promptSuggestions: !!input.suggestion,
            ...reasoning(input.effort),
            permissionMode,
            ...(permissionMode === "bypassPermissions"
              ? { allowDangerouslySkipPermissions: true }
              : {
                  canUseTool: permissions(input, abortController.signal, clean),
                  askWhenAutoModeCannotCheck: permissionMode === "auto",
                }),
            settingSources: [],
            settings: {
              ...(input.fast !== undefined ? { fastMode: input.fast } : {}),
              disableClaudeAiConnectors: true,
              disableAllHooks: true,
              ...(ask.length && { permissions: { ask: [...ask] } }),
            },
            systemPrompt: {
              type: "preset",
              preset: "claude_code",
              append:
                "Read CLAUDE.md and AGENTS.md in this worktree. Find project skills at .claude/skills/<name>/SKILL.md and use Read for the ones relevant to the task. Use the rofoundry MCP tools for builds and Studio operations. Only request staging publication when the user asks.",
            },
            tools: ["Read", "Glob", "Grep", "Edit", "Write", "Bash", "ToolSearch"],
            strictMcpConfig: true,
            mcpServersDelivery: "initialize",
            mcpServers: {
              rofoundry: { type: "http", url, headers: { Authorization: `Bearer ${token}` } },
            },
          },
        });
        try {
          let finished = false;
          for await (const frame of stream) {
            signal.throwIfAborted();
            if (finished) {
              if (frame.type !== "prompt_suggestion") continue;
              input.suggestion?.publish(clean(frame.suggestion));
              return;
            }
            if (frame.type === "result" || (frame.type === "assistant" && frame.error))
              input.onSettled?.();
            consume(frame);
            if (frame.type === "result") {
              if (!input.suggestion) return;
              finished = true;
              complete();
            }
          }
          if (finished) return;
          throw new ClaudeError({
            reason: "sdk",
            message: "Claude stopped before returning a result.",
          });
        } finally {
          stream.close();
        }
      } finally {
        signal.removeEventListener("abort", cancel);
        cancel();
      }
    }),
    catch: (cause) =>
      input.signal.aborted
        ? new ClaudeError({ reason: "cancelled", message: "Claude turn cancelled." })
        : cause instanceof ClaudeError
          ? cause
          : new ClaudeError({
              reason: "sdk",
              message:
                cause instanceof RuntimeError
                  ? cause.message
                  : "Claude Code failed to start or stream a response.",
            }),
  });
