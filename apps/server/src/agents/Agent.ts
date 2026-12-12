import type { TurnOptions, TurnUsage } from "@hephaistos/contracts";
import type * as Effect from "effect/Effect";
export type AgentEvent =
  | { type: "session"; sessionId: string }
  | { type: "text"; text: string }
  | { type: "tool"; tool: string; id: string; detail?: string }
  | { type: "file"; path: string; id: string }
  | { type: "usage"; usage: TurnUsage };

export interface AgentInput extends TurnOptions {
  folder: string;
  prompt: string;
  sessionId?: string;
  mcp: { url: string; token: string };
  signal: AbortSignal;
  onEvent: (event: AgentEvent) => void;
  ask: (request: { tool: string; description: string }, signal: AbortSignal) => Promise<boolean>;
}

export type AgentRunner = (input: AgentInput) => Effect.Effect<void, Error>;

export function validGateway({ url, token }: AgentInput["mcp"]) {
  const endpoint = URL.parse(url);
  return (
    endpoint?.protocol === "http:" &&
    endpoint.hostname === "127.0.0.1" &&
    !endpoint.username &&
    !endpoint.password &&
    !endpoint.search &&
    !endpoint.hash &&
    !!token
  );
}

export function output(input: AgentInput, credentials: (string | undefined)[]) {
  const secrets = [input.mcp.token, ...credentials].filter((s): s is string => !!s);
  const clean = (text: string) =>
    secrets.reduce((value, secret) => value.replaceAll(secret, "[redacted]"), text);
  let pending = "";
  const text = (value: string) => {
    const chunk = clean(pending + value);
    let count = 0;
    for (const secret of secrets) {
      for (let i = Math.min(chunk.length, secret.length - 1); i > count; i--) {
        if (chunk.endsWith(secret.slice(0, i))) {
          count = i;
          break;
        }
      }
    }
    pending = chunk.slice(chunk.length - count);
    if (chunk.length > count)
      input.onEvent({ type: "text", text: chunk.slice(0, chunk.length - count) });
  };
  const flush = () => {
    if (pending) input.onEvent({ type: "text", text: pending });
    pending = "";
  };
  return { clean, text, flush };
}
