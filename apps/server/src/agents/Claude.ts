import {
  query,
  type CanUseTool,
  type Options,
  type SDKMessage,
} from "@anthropic-ai/claude-agent-sdk";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export type AgentEvent =
  | { type: "session"; sessionId: string }
  | { type: "text"; text: string }
  | { type: "tool"; tool: string; id: string }
  | { type: "file"; path: string; id: string }
  | { type: "cost"; usd: number };

export interface AgentInput {
  folder: string;
  prompt: string;
  sessionId?: string;
  model?: string;
  mcp: { url: string; token: string };
  signal: AbortSignal;
  onEvent: (event: AgentEvent) => void;
  ask: (request: { tool: string; description: string }, signal: AbortSignal) => Promise<boolean>;
}

export class ClaudeError extends Schema.TaggedError<ClaudeError>()("ClaudeError", {
  reason: Schema.Literals(["cancelled", "gateway", "authentication", "turn", "sdk"]),
  message: Schema.String,
}) {}

export function claudeEnvironment() {
  const keys = new Set([
    "APPDATA",
    "LOCALAPPDATA",
    "USERPROFILE",
    "HOME",
    "PATH",
    "PATHEXT",
    "SYSTEMROOT",
    "WINDIR",
    "COMSPEC",
    "TEMP",
    "TMP",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "PROGRAMDATA",
    "LANG",
    "CLAUDE_CONFIG_DIR",
    "CLAUDE_CODE_GIT_BASH_PATH",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
  ]);
  return Object.fromEntries(
    Object.entries(process.env).filter(([key]) => keys.has(key.toUpperCase())),
  );
}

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
      (request.mcpServer && request.mcpServer.name !== "hephaistos") ||
      (tool.startsWith("mcp__") && !tool.startsWith("mcp__hephaistos__"))
    )
      return deny;
    const target =
      tool.startsWith("mcp__hephaistos__") && Object.keys(args).length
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

function events(emit: AgentInput["onEvent"], clean: (value: string) => string) {
  const edits = new Map<string, string>();
  return (frame: SDKMessage) => {
    switch (frame.type) {
      case "system":
        if (frame.subtype === "init") emit({ type: "session", sessionId: clean(frame.session_id) });
        break;
      case "assistant":
        if (frame.error) {
          if (frame.error === "authentication_failed") {
            throw new ClaudeError({ reason: "authentication", message: "Sign in to Claude Code." });
          }
          break;
        }
        for (const block of frame.message.content) {
          if (block.type === "text") emit({ type: "text", text: clean(block.text) });
          if (block.type !== "tool_use") continue;
          emit({ type: "tool", tool: clean(block.name), id: clean(block.id) });
          const args = block.input;
          if (
            (block.name === "Write" || block.name === "Edit") &&
            typeof args === "object" &&
            args !== null &&
            "file_path" in args &&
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
        }
        break;
      case "result":
        emit({ type: "cost", usd: frame.total_cost_usd });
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

type Start = (params: {
  prompt: string;
  options: Options;
}) => AsyncIterable<SDKMessage> & { close(): void };

export const makeRun = (start: Start) => (input: AgentInput) =>
  Effect.tryPromise({
    try: async (fiber) => {
      const signal = AbortSignal.any([fiber, input.signal]);
      signal.throwIfAborted();
      const { url, token } = input.mcp;
      const endpoint = URL.parse(url);
      if (
        endpoint?.protocol !== "http:" ||
        endpoint.hostname !== "127.0.0.1" ||
        endpoint.username ||
        endpoint.password ||
        endpoint.search ||
        endpoint.hash ||
        !token
      ) {
        throw new ClaudeError({ reason: "gateway", message: "Invalid local tool gateway." });
      }
      const secrets = [
        token,
        process.env.ANTHROPIC_API_KEY,
        process.env.ANTHROPIC_AUTH_TOKEN,
        process.env.CLAUDE_CODE_OAUTH_TOKEN,
      ];
      const clean = (value: string) => {
        for (const secret of secrets) {
          if (secret) value = value.replaceAll(secret, "[redacted]");
        }
        return value;
      };
      const abortController = new AbortController();
      const cancel = () => abortController.abort();
      signal.addEventListener("abort", cancel, { once: true });
      const consume = events(input.onEvent, clean);
      try {
        const stream = start({
          prompt: clean(input.prompt),
          options: {
            cwd: input.folder,
            env: claudeEnvironment(),
            ...(input.model ? { model: input.model } : {}),
            ...(input.sessionId === undefined ? {} : { resume: input.sessionId }),
            abortController,
            permissionMode: "default",
            canUseTool: permissions(input, abortController.signal, clean),
            settingSources: [],
            settings: {
              disableClaudeAiConnectors: true,
              disableAllHooks: true,
              permissions: { ask: ["Bash", "Write", "Edit", "mcp__hephaistos__*"] },
            },
            systemPrompt: {
              type: "preset",
              preset: "claude_code",
              append:
                "Read CLAUDE.md and AGENTS.md in this worktree. Find project skills at .claude/skills/<name>/SKILL.md and use Read for the ones relevant to the task. Use the hephaistos MCP tools for builds and Studio operations. Only request staging publication when the user asks.",
            },
            tools: ["Read", "Glob", "Grep", "Edit", "Write", "Bash", "ToolSearch"],
            strictMcpConfig: true,
            mcpServersDelivery: "initialize",
            mcpServers: {
              hephaistos: { type: "http", url, headers: { Authorization: `Bearer ${token}` } },
            },
          },
        });
        try {
          for await (const frame of stream) {
            signal.throwIfAborted();
            consume(frame);
            if (frame.type === "result") return;
          }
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
    },
    catch: (cause) =>
      input.signal.aborted
        ? new ClaudeError({ reason: "cancelled", message: "Claude turn cancelled." })
        : cause instanceof ClaudeError
          ? cause
          : new ClaudeError({
              reason: "sdk",
              message: "Claude Code failed to start or stream a response.",
            }),
  });

export const run = makeRun(query);
