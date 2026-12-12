import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { ProjectId } from "@hephaistos/contracts";
import * as Memory from "../projects/Memory.ts";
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

it("delivers the playtest verdict with its image and denies review credentials", () =>
  withGateway(
    [
      {
        name: "playtest",
        description: "Test",
        parameters: { scenario: Schema.String },
        run: () =>
          Effect.succeed({
            structuredContent: { verdict: "PASS" },
            images: [{ data: "AAAA", mimeType: "image/png" as const }],
          }),
      },
    ],
    async (gateway, folder) => {
      const normal = gateway.issue({ folder, threadId: "first" });
      const review = gateway.issue({ folder, threadId: "review", review: true });
      const message = call("playtest", { scenario: "boot" });
      expect(await send(review, message)).toMatchObject({ error: { code: -32602 } });
      expect(await send(normal, message)).toMatchObject({
        result: {
          content: [
            { type: "text", text: JSON.stringify({ verdict: "PASS" }) },
            { type: "image", mimeType: "image/png", data: "AAAA" },
          ],
        },
      });
    },
  ));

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

it("shares durable memory only within a project and prevents stale changes and review writes", async () => {
  const home = mkdtempSync(join(tmpdir(), "hephaistos memory "));
  onTestFinished(() => rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  const projectId = ProjectId.make(randomUUID());
  const memory = Memory.make(home);
  const store = memory.forProject(projectId);
  await withGateway(memory.tools, async (gateway, folder) => {
    const writer = gateway.issue({ projectId, threadId: "first", folder });
    const second = gateway.issue({ projectId, threadId: "second", folder });
    const reviewer = gateway.issue({ projectId, threadId: "third", folder, review: true });
    const foreign = gateway.issue({
      projectId: ProjectId.make(randomUUID()),
      threadId: "other",
      folder,
    });
    const note = {
      title: 'Berries: "trust"',
      kind: "decision",
      body: "Bring three berries.\n---\nThen carry the egg.",
    };
    expect(await send(writer, call("memory_write", note))).toMatchObject({
      result: { isError: false },
    });
    const [fact] = await Effect.runPromise(store.list);
    expect(fact).toMatchObject({ ...note, author: "first" });
    const { id, revision } = fact!;
    const path = join(home, "projects", projectId, "memory");
    expect(readFileSync(join(path, "MEMORY.md"), "utf8")).toContain(id);
    expect(readFileSync(join(path, id + ".md"), "utf8")).toContain(note.body);
    expect(await send(second, call("memory_search", { query: "THREE" }))).toMatchObject({
      result: { structuredContent: { matches: [{ id }] } },
    });
    expect(await send(reviewer, call("memory_read", { id }))).toMatchObject({
      result: { structuredContent: { fact } },
    });
    expect(await send(foreign, call("memory_read", { id }))).toMatchObject({
      result: { isError: true },
    });
    expect(await send(foreign, call("memory_search", { query: "" }))).toMatchObject({
      result: { structuredContent: { matches: [] } },
    });
    expect(await send(foreign, call("memory_write", { ...note, projectId }))).toMatchObject({
      error: { code: -32602 },
    });
    expect(await send(writer, call("memory_read", { id: "../evil" }))).toMatchObject({
      error: { code: -32602 },
    });
    expect(await send(reviewer, call("memory_write", note))).toMatchObject({
      error: { code: -32602, message: "Unknown tool" },
    });
    expect(await send(reviewer, call("build"))).toMatchObject({
      error: { code: -32602, message: "Unknown tool" },
    });
    const results = await Promise.all(
      [writer, second].map((grant, i) =>
        send(
          grant,
          call("memory_write", { ...note, body: "edit " + i, previous: { id, revision } }),
        ),
      ),
    );
    expect(results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ result: expect.objectContaining({ isError: false }) }),
        expect.objectContaining({ result: expect.objectContaining({ isError: true }) }),
      ]),
    );
    await expect(Effect.runPromise(store.remove({ id, revision }))).rejects.toThrow(/changed/);
    const reopened = Memory.make(home);
    const [fresh] = await Effect.runPromise(reopened.forProject(projectId).list);
    expect(fresh?.body).toMatch(/^edit [01]$/);
    expect(await Effect.runPromise(reopened.instructions(projectId))).toContain(id);
    await Effect.runPromise(reopened.forProject(projectId).remove(fresh!));
    expect(await Effect.runPromise(store.list)).toEqual([]);
    expect(readFileSync(join(path, "MEMORY.md"), "utf8")).not.toContain(id);
  });
});
