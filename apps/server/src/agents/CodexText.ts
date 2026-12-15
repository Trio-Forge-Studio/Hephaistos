import { execFile } from "node:child_process";
import * as Effect from "effect/Effect";
import { redactor, type TextRequest } from "./Agent.ts";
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

const USED = /tokens used\r?\n(\d[\d\s,.]*?)\s*$/;

export const generateText = (dataDirectory: string, request: TextRequest) =>
  Effect.tryPromise({
    try: (signal) => {
      const clean = redactor([process.env.OPENAI_API_KEY]);
      return new Promise<string>((resolve, reject) => {
        const child = execFile(
          binary("codex"),
          args(request),
          { cwd: dataDirectory, env: environment("codex"), signal, windowsHide: true },
          (error, stdout, stderr) => {
            if (error) return reject(error);
            const tokens = request.onUsage && USED.exec(stderr)?.[1];
            if (tokens) request.onUsage?.({ tokens: Number(tokens.replaceAll(/\D/g, "")) });
            resolve(clean(stdout.trim()));
          },
        );
        child.stdin?.on("error", () => child.kill()).end(clean(request.input));
      });
    },
    catch: () => new CodexError({ message: "Codex could not generate text." }),
  });
