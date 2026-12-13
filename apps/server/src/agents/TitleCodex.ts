import { execFile } from "node:child_process";
import type { ReasoningEffort } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import { redactor, titleInput, titleInstructions } from "./Agent.ts";
import { binary, environment } from "./Binaries.ts";
import { CodexError } from "./Codex.ts";

const args = (model: string, effort?: ReasoningEffort) => [
  "exec",
  "--ephemeral",
  "--thread-source",
  "thread_title",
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
  "developer_instructions=" + JSON.stringify(titleInstructions + " Do not use tools."),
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

export const generateTitle = (
  dataDirectory: string,
  project: string,
  prompt: string,
  model = "gpt-5.6-luna",
  effort?: ReasoningEffort,
) =>
  Effect.tryPromise({
    try: (signal) => {
      const clean = redactor([process.env.OPENAI_API_KEY]);
      return new Promise<string>((resolve, reject) => {
        const child = execFile(
          binary("codex"),
          args(model, effort),
          { cwd: dataDirectory, env: environment("codex"), signal, windowsHide: true },
          (error, stdout) => {
            if (error) reject(error);
            else resolve(clean(stdout.trim()));
          },
        );
        child.stdin?.on("error", () => child.kill()).end(titleInput(project, prompt, clean));
      });
    },
    catch: () => new CodexError({ message: "Codex could not name the thread." }),
  });
