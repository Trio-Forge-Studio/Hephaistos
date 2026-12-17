import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Provider } from "@rofoundry/contracts";
import { runtimePackage, windowsPackages } from "../toolchain/Runtime.ts";

function providerTools() {
  const home = process.env.ROFOUNDRY_HOME;
  if (!windowsPackages || !home) return undefined;
  const local = process.env.LOCALAPPDATA ?? join(homedir(), "AppData/Local");
  let codex: string | undefined;
  try {
    // The vendor install points bin at a versioned folder with the matching command helpers.
    codex = dirname(realpathSync(join(local, "Programs/OpenAI/Codex/bin")));
  } catch {
    // A user without the vendor install can set up a private copy.
  }
  return {
    claude: runtimePackage(home, "claude", windowsPackages.claude, join(homedir(), ".local/bin")),
    codex: runtimePackage(home, "codex", windowsPackages.codex, codex),
  };
}
const tools = providerTools();
const entries = { claude: "claude.exe", codex: "bin/codex.exe" };

export async function installedBinary(provider: Provider, signal: AbortSignal) {
  if (!tools) return bundled(provider);
  const directory = await tools[provider].find(signal);
  return directory && join(directory, entries[provider]);
}

export async function binary(provider: Provider, signal: AbortSignal) {
  if (!tools) return bundled(provider);
  return join(await tools[provider].ensure(signal), entries[provider]);
}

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

function bundled(provider: Provider) {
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
