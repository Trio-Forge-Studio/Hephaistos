import { execFile } from "node:child_process";
import * as Effect from "effect/Effect";
import { RuntimeError } from "../toolchain/Runtime.ts";
import { redactor, type TextProblem, type TextRequest } from "./Agent.ts";
import { binary, environment } from "./Binaries.ts";
import { CodexError } from "./Codex.ts";

const args = ({ instructions, model = "gpt-5.6-luna", effort, title }: TextRequest) => [
  "exec",
  "--ephemeral",
  ...(title ? ["--thread-source", "thread_title"] : []),
  "--ignore-user-config",
  "--ignore-rules",
  "--skip-git-repo-check",
  "--sandbox",
  "read-only",
  "--model",
  model,
  ...(effort ? ["-c", "model_reasoning_effort=" + JSON.stringify(effort)] : []),
  "-c",
  'approval_policy="never"',
  "-c",
  "agents.max_depth=0",
  "-c",
  'web_search="disabled"',
  "-c",
  "include_environment_context=false",
  "-c",
  "features.skip_host_skill_discovery=true",
  "-c",
  "developer_instructions=" + JSON.stringify(instructions + " Do not use tools."),
  ...[
    "hooks",
    "apps",
    "plugins",
    "shell_tool",
    "view_image",
    "image_generation",
    "browser_use",
    "computer_use",
    "multi_agent",
    "multi_agent_v2",
    "goals",
    "request_permissions_tool",
  ].flatMap((feature) => ["--disable", feature]),
  "-",
];

const problems: readonly (readonly [RegExp, TextProblem])[] = [
  [/usage limit|hit your limit|quota|rate limit|too many requests|\b429\b/i, "limit"],
  [/\bmodel\b.*\b(?:not supported|not found|does not exist|not available)\b/i, "model"],
  [/overloaded|at capacity|service unavailable|\b(?:503|529)\b/i, "overloaded"],
  [/billing|payment|insufficient credits/i, "billing"],
  [/server error|\b(?:500|502)\b/i, "server"],
  [/unauthorized|\b401\b|not logged in|log ?in again|sign ?in again/i, "authentication"],
];

/** Names the problem in the CLI's error lines, which can hold private details, and drops the rest. */
export const codexProblem = (stderr: string) => {
  const errors = stderr
    .split(/\r?\n/)
    .filter((line) => line.startsWith("ERROR:"))
    .join("\n");
  return problems.find(([pattern]) => pattern.test(errors))?.[1];
};

const failure = (problem?: TextProblem) =>
  new CodexError({ message: "Codex could not generate text.", problem });

const USED = /tokens used\r?\n(\d[\d\s,.]*?)\s*$/;

export const generateText = (dataDirectory: string, request: TextRequest) =>
  Effect.tryPromise({
    try: async (signal) => {
      const executable = await binary("codex", signal);
      const clean = redactor([process.env.OPENAI_API_KEY]);
      return new Promise<string>((resolve, reject) => {
        const child = execFile(
          executable,
          args(request),
          { cwd: dataDirectory, env: environment("codex"), signal, windowsHide: true },
          (error, stdout, stderr) => {
            if (error) return reject(failure(codexProblem(stderr)));
            const tokens = request.onUsage && USED.exec(stderr)?.[1];
            if (tokens) request.onUsage?.({ tokens: Number(tokens.replaceAll(/\D/g, "")) });
            resolve(clean(stdout.trim()));
          },
        );
        child.stdin?.on("error", () => child.kill()).end(clean(request.input));
      });
    },
    catch: (cause) =>
      cause instanceof RuntimeError
        ? new CodexError({ message: cause.message })
        : cause instanceof CodexError
          ? cause
          : failure(),
  });
