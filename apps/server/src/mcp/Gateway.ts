import type { ProjectId } from "@hephaistos/contracts";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { log, logFailure } from "@hephaistos/contracts/diagnostics";
import * as ByteSize from "effect/ByteSize";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { HttpServerRequest as Request, HttpServerResponse as Response } from "effect/http";
import { build } from "./Build.ts";

export interface Workspace {
  readonly review?: boolean;
  readonly projectId?: ProjectId;
  readonly threadId: string;
  readonly folder: string;
}
export interface ToolResult {
  readonly structuredContent: Schema.JsonObject;
  readonly isError?: boolean;
  readonly images?: readonly { readonly data: string; readonly mimeType: "image/png" }[];
}
type Observe = (name: string, result: ToolResult) => void;
export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly parameters: Readonly<Record<string, Schema.ConstraintDecoder<unknown>>>;
  readonly run: (
    workspace: Workspace,
    args: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<ToolResult, Error>;
}

const reviewTools = new Set([
  "asset_list",
  "memory_read",
  "memory_search",
  "orchestrator_capabilities",
  "thread_list",
  "thread_read",
  "task_status",
]);
export function reviewTool(name: string) {
  return reviewTools.has(name);
}
const object = Schema.Record(Schema.String, Schema.Unknown);
const isRequest = Schema.is(
  Schema.Struct({
    jsonrpc: Schema.Literal("2.0"),
    id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Int])),
    method: Schema.String,
    params: Schema.optionalKey(object),
  }),
);
const isCall = Schema.is(
  Schema.Struct({ name: Schema.String, arguments: Schema.optionalKey(object) }),
);
const versions = ["2025-11-25", "2025-06-18", "2025-03-26"];
const unauthorized = Response.empty({ status: 401, headers: { "www-authenticate": "Bearer" } });
const rpcError = (id: string | number | null, code: number, message: string, status = 200) =>
  Response.jsonUnsafe({ jsonrpc: "2.0", id, error: { code, message } }, { status });

function register(tool: Tool) {
  const schema = Schema.Struct(tool.parameters);
  const { schema: json, definitions } = Schema.toJsonSchemaDocument(schema);
  const inputSchema =
    Object.keys(tool.parameters).length === 0
      ? { type: "object", properties: {}, additionalProperties: false }
      : { ...json, additionalProperties: false, $defs: definitions };
  return {
    description: { name: tool.name, description: tool.description, inputSchema },
    parameters: tool.parameters,
    decode: Schema.decodeUnknownEffect(schema),
    run: tool.run,
  };
}

function toolResponse({ structuredContent, images = [], isError = false }: ToolResult) {
  return {
    isError,
    structuredContent,
    content: [
      { type: "text", text: JSON.stringify(structuredContent) },
      ...images.map(({ data, mimeType }) => ({ type: "image", data, mimeType })),
    ],
  };
}

export const make = Effect.fn("Gateway.make")(function* (
  dataDirectory: string,
  extraTools: readonly Tool[],
) {
  const tools = new Map<string, ReturnType<typeof register>>();
  const builtin: Tool = {
    name: "build",
    description: "Lint and compile this thread's game.",
    parameters: {},
    run: ({ folder }) => build(dataDirectory, folder),
  };
  for (const tool of [builtin, ...extraTools]) {
    if (tools.has(tool.name)) return yield* Effect.die("Duplicate MCP tool");
    tools.set(tool.name, register(tool));
  }
  const grants = new Map<
    string,
    {
      workspace: Workspace;
      observe: Observe | undefined;
      revoked: Deferred.Deferred<void>;
      buildLock: Semaphore.Semaphore;
    }
  >();
  const server = yield* NodeHttpServer.make(() => createServer(), {
    host: "127.0.0.1",
    port: 0,
    disablePreemptiveShutdown: true,
  });
  if (!("port" in server.address)) return yield* Effect.die("Expected IPv4 loopback");
  const host = `127.0.0.1:${server.address.port}`;
  const origin = `http://${host}`;
  const serve = Effect.gen(function* () {
    const request = yield* Request.HttpServerRequest;
    const { headers } = request;
    if (request.url !== "/mcp") return Response.empty({ status: 404 });
    if (headers.host !== host || (headers.origin !== undefined && headers.origin !== origin))
      return Response.empty({ status: 403 });
    const grant = grants.get(headers.authorization ?? "");
    if (!grant) return unauthorized;
    if (request.method !== "POST")
      return Response.empty({ status: 405, headers: { allow: "POST" } });
    if (headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json")
      return Response.empty({ status: 415 });
    const version = headers["mcp-protocol-version"];
    if (version !== undefined && !versions.includes(version))
      return Response.empty({ status: 400 });
    const body = yield* request.json.pipe(
      Effect.provideService(Request.MaxBodySize, ByteSize.kibibytes(1024)),
      Effect.result,
    );
    if (Result.isFailure(body)) return rpcError(null, -32700, "Parse error", 400);
    if (!isRequest(body.success)) return rpcError(null, -32600, "Invalid request", 400);
    const { method, id, params } = body.success;
    if (id === undefined) return Response.empty({ status: 202 });
    const reply = (result: unknown) => Response.jsonUnsafe({ jsonrpc: "2.0", id, result });
    const invalid = () => rpcError(id, -32602, "Invalid parameters");
    switch (method) {
      case "initialize": {
        const requested = params?.protocolVersion;
        if (typeof requested !== "string") return invalid();
        return reply({
          protocolVersion: versions.includes(requested) ? requested : versions[0],
          capabilities: { tools: {} },
          serverInfo: { name: "hephaistos", version: "0.0.0" },
        });
      }
      case "ping":
        return reply({});
      case "tools/list":
        return reply({
          tools: Array.from(tools.values(), (tool) => tool.description),
        });
      case "tools/call": {
        if (!isCall(params)) return invalid();
        const tool = tools.get(params.name);
        if (!tool || (grant.workspace.review && !reviewTool(params.name)))
          return rpcError(id, -32602, "Unknown tool");
        const args = params.arguments ?? {};
        if (Object.keys(args).some((key) => !Object.hasOwn(tool.parameters, key))) return invalid();
        const decoded = yield* tool.decode(args).pipe(Effect.result);
        if (Result.isFailure(decoded)) return invalid();
        if (grants.get(headers.authorization ?? "") !== grant) return unauthorized;
        const run = Effect.suspend(() => tool.run(grant.workspace, decoded.success));
        const result =
          params.name === "build" || params.name === "playtest"
            ? grant.buildLock.withPermits(1)(run)
            : run;
        return yield* result.pipe(
          Effect.tap((value) => (value.isError ? log("tool.failed") : Effect.void)),
          Effect.tapCause(logFailure("tool.failed")),
          Effect.withSpan(`Gateway.tool.${params.name}`, {
            attributes: { threadId: grant.workspace.threadId },
          }),
          Effect.tap((value) => Effect.sync(() => grant.observe?.(params.name, value))),
          Effect.map((value) => reply(toolResponse(value))),
          Effect.catchCause(() =>
            Effect.succeed(
              reply(
                toolResponse({
                  isError: true,
                  structuredContent: { message: "Tool execution failed." },
                }),
              ),
            ),
          ),
          Effect.raceFirst(Deferred.await(grant.revoked).pipe(Effect.as(unauthorized))),
        );
      }
      default:
        return rpcError(id, -32601, "Method not found");
    }
  });
  yield* server.serve(Effect.interruptible(serve));
  return {
    issue(workspace: Workspace, observe?: Observe) {
      const token = randomBytes(32).toString("hex");
      const key = `Bearer ${token}`;
      const revoked = Deferred.makeUnsafe<void>();
      grants.set(key, {
        observe,
        workspace: Object.freeze({ ...workspace }),
        revoked,
        buildLock: Semaphore.makeUnsafe(1),
      });
      return {
        url: origin + "/mcp",
        token,
        revoke: () => {
          grants.delete(key);
          Deferred.doneUnsafe(revoked, Effect.void);
        },
      };
    },
  };
});
