import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Provider } from "@hephaistos/contracts";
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

export function binary(provider: Provider) {
  const local = createRequire(typeof __filename === "string" ? __filename : import.meta.url);
  if (process.platform === "linux") {
    if (provider === "claude")
      return local.resolve("@anthropic-ai/claude-agent-sdk-linux-x64/claude");
    return join(
      dirname(local.resolve("@openai/codex/package.json")),
      "vendor",
      "x86_64-unknown-linux-musl",
      "bin",
      "codex",
    );
  }
  if (provider === "claude") {
    const sdk = createRequire(local.resolve("@anthropic-ai/claude-agent-sdk"));
    return sdk.resolve("@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe");
  }
  const resolveCodex = createRequire(local.resolve("@openai/codex/package.json"));
  return join(
    dirname(resolveCodex.resolve("@openai/codex-win32-x64/package.json")),
    "vendor",
    "x86_64-pc-windows-msvc",
    "bin",
    "codex.exe",
  );
}
export function environment(provider: Provider) {
  const env = claudeEnvironment();
  if (provider === "claude") return env;
  return {
    ...Object.fromEntries(
      Object.entries(env).filter(
        ([key]) => !key.startsWith("ANTHROPIC_") && !key.startsWith("CLAUDE_"),
      ),
    ),
    CODEX_HOME: process.env.CODEX_HOME,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  };
}
