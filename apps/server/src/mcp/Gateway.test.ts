import { readdirSync, cpSync, mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it, onTestFinished } from "vitest";
import { make, type Tool } from "./Gateway.ts";

type Gateway = Effect.Success<ReturnType<typeof make>>;
type Connection = ReturnType<Gateway["issue"]>;

function withGateway(
  tools: readonly Tool[],
  check: (gateway: Gateway, home: string) => Promise<void>,
) {
  const home = mkdtempSync(join(tmpdir(), "hephaistos mcp "));
  onTestFinished(() => rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  return Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(make(home, tools), (gateway) => Effect.promise(() => check(gateway, home))),
    ),
  );
}

function post({ url, token }: Connection, body: unknown, headers: Record<string, string> = {}) {
  return fetch(url, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      authorization: "Bearer " + token,
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const rpc = (method: string, params = {}) => ({ jsonrpc: "2.0", id: 1, method, params });
const call = (name: string, args = {}) => rpc("tools/call", { name, arguments: args });
async function send(connection: Connection, message: unknown) {
  const response = await post(connection, message);
  expect(response.status).toBe(200);
  const text = await response.text();
  expect(text).not.toContain(connection.token);
  return JSON.parse(text) as unknown;
}

it("negotiates streamable HTTP and lists the registered tools on one loopback endpoint", async () => {
  let url = "";
  await withGateway([], async (gateway, folder) => {
    const connection = gateway.issue({ folder, threadId: "first" });
    url = connection.url;
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    const protocolVersion = "2025-11-25";
    expect(
      await send(
        connection,
        rpc("initialize", {
          protocolVersion,
          capabilities: {},
          clientInfo: { name: "test", version: "1" },
        }),
      ),
    ).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: { protocolVersion, capabilities: { tools: {} } },
    });
    const ready = await post(
      connection,
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { "mcp-protocol-version": protocolVersion },
    );
    expect(ready.status).toBe(202);
    expect(await ready.text()).toBe("");
    expect(await send(connection, rpc("tools/list"))).toMatchObject({
      result: {
        tools: [{ name: "build", inputSchema: { type: "object", additionalProperties: false } }],
      },
    });
    expect(
      (await fetch(url, { headers: { authorization: "Bearer " + connection.token } })).status,
    ).toBe(405);
    expect((await post(connection, rpc("ping"), { origin: "https://other.invalid" })).status).toBe(
      403,
    );
    expect((await post(connection, rpc("ping"), { "mcp-protocol-version": "bad" })).status).toBe(
      400,
    );
    expect((await post(connection, "{")).status).toBe(400);
    expect(await send(connection, rpc("missing"))).toMatchObject({ error: { code: -32601 } });
  });
  await expect(fetch(url)).rejects.toThrow();
});

it("resolves concurrent callers by credential and rejects workspace overrides", () =>
  withGateway(
    [
      {
        name: "studio_query",
        description: "Read the owned session",
        parameters: { query: Schema.String },
        run: ({ threadId }, args) =>
          Effect.succeed({ structuredContent: { threadId, query: String(args.query) } }),
      },
    ],
    async (gateway) => {
      const a = gateway.issue({ threadId: "a", folder: "first" });
      const b = gateway.issue({ threadId: "b", folder: "second" });
      expect(a.url).toBe(b.url);
      expect(a.token).not.toBe(b.token);
      const message = call("studio_query", { query: "test" });
      expect((await fetch(a.url, { method: "POST" })).status).toBe(401);
      expect((await post({ ...a, token: "bad" }, message)).status).toBe(401);
      const results = await Promise.all([send(a, message), send(b, message)]);
      expect(results).toMatchObject(
        ["a", "b"].map((threadId) => ({
          result: { structuredContent: { threadId, query: "test" } },
        })),
      );
      const invalidCalls = [
        call("build", { folder: "second" }),
        call("studio_query", { query: "test", threadId: "b" }),
        call("studio_query", { query: 42 }),
        call("publish_request"),
      ];
      for (const response of await Promise.all(invalidCalls.map((invalid) => send(a, invalid)))) {
        expect(response).toMatchObject({ error: { code: -32602 } });
      }
      a.revoke();
      a.revoke();
      expect((await post(a, message)).status).toBe(401);
      expect(await send(b, message)).toEqual(results[1]);
    },
  ));

it("interrupts pending calls on revocation", async () => {
  const started = Promise.withResolvers<void>();
  await withGateway(
    [
      {
        name: "wait",
        description: "Wait",
        parameters: {},
        run: () => Effect.sync(() => started.resolve()).pipe(Effect.andThen(Effect.never)),
      },
    ],
    async (gateway, folder) => {
      const connection = gateway.issue({ threadId: "one", folder });
      const response = post(connection, call("wait"));
      await started.promise;
      connection.revoke();
      expect((await response).status).toBe(401);
    },
  );
});

it("keeps preparation failures and handler errors out of the response", () =>
  withGateway(
    [
      {
        name: "fail",
        description: "Fail",
        parameters: {},
        run: () => Effect.die("private detail"),
      },
    ],
    async (gateway, folder) => {
      const connection = gateway.issue({ threadId: "one", folder });
      for (const result of await Promise.all(
        ["fail", "build"].map((name) => send(connection, call(name))),
      )) {
        expect(result).toMatchObject({ result: { isError: true } });
        expect(JSON.stringify(result)).not.toContain("private detail");
        expect(JSON.stringify(result)).not.toContain("hephaistos mcp");
      }
    },
  ));

it.runIf(process.env.HEPHAISTOS_TEST_TOOLCHAIN === "1")(
  "builds the real template and reports lint and compiler locations",
  () =>
    withGateway([], async (gateway, home) => {
      const folder = join(home, "game");
      cpSync(join(import.meta.dirname, "../../../../packages/game-template/template"), folder, {
        recursive: true,
      });
      const connection = gateway.issue({ threadId: "build", folder });
      const clean = await send(connection, call("build"));
      expect(clean).toMatchObject({
        result: {
          isError: false,
          structuredContent: {
            ok: true,
            filesLinted: readdirSync(join(folder, "src"), {
              recursive: true,
              encoding: "utf8",
            }).filter((file) => /\.tsx?$/.test(file)).length,
            errors: [],
          },
        },
      });
      expect(existsSync(join(folder, "out/server/main.server.luau"))).toBe(true);
      const file = "src/client/raw.tsx";
      writeFileSync(
        join(folder, file),
        'export const raw = <textlabel Text="Bad" />;\nexport const x: number = "broken";',
      );
      const failed = await send(connection, call("build"));
      expect(failed).toMatchObject({
        result: {
          isError: true,
          structuredContent: {
            ok: false,
            errors: expect.arrayContaining([
              expect.objectContaining({
                stage: "lint",
                file,
                line: 1,
                code: "hephaistos(no-raw-text)",
              }),
              expect.objectContaining({ stage: "compile", file, line: 2, code: "TS2322" }),
            ]),
          },
        },
      });
      expect(JSON.stringify(failed)).not.toContain("compile.log");
    }),
  240_000,
);
