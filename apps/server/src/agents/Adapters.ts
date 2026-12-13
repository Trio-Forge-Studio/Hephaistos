import type { Provider } from "@hephaistos/contracts";
import type { AgentAdapter } from "./Agent.ts";
import * as Codex from "./Codex.ts";
import * as CodexText from "./CodexText.ts";
import * as Claude from "./Claude.ts";
export const providers: Record<Provider, AgentAdapter> = {
  claude: Claude,
  codex: { run: Codex.run, generateText: CodexText.generateText },
};
