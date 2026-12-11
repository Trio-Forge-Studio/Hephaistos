import * as Crypto from "node:crypto";
import * as Http from "node:http";
import * as Path from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { type Connection, Hub, RPC_PATH } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http";
import { RpcSerialization, RpcServer } from "effect/rpc";

import * as Threads from "./threads/Threads.ts";
import * as Database from "./persistence/Database.ts";
import { create, type Starter } from "./projects/CreateProject.ts";
import { ProjectStore } from "./projects/ProjectStore.ts";

export const layer = (
  dataDirectory: string,
  migrationsFolder: string,
  starter: Starter,
  services: Threads.Services,
) => {
  const databasePath = Path.join(dataDirectory, "hephaistos.sqlite");
  const handlers = Hub.toLayer(
    Effect.gen(function* () {
      const projects = yield* ProjectStore;
      const sql = yield* SqliteClient.SqliteClient;
      const threads = yield* Threads.make(services);
      return {
        ...threads,
        createProject: (input) => create(starter, input),
        listProjects: () => projects.list,
        serverInfo: () =>
          Effect.gen(function* () {
            const rows = yield* sql<{
              readonly version: string;
            }>`SELECT sqlite_version() AS version`.pipe(Effect.orDie);
            return {
              nodeVersion: process.versions.node,
              sqliteVersion: rows[0]?.version ?? "unknown",
              dataDirectory,
              databasePath,
            };
          }),
      };
    }),
  );
  return handlers.pipe(
    Layer.provide(ProjectStore.layer),
    Layer.provide(NodeFileSystem.layer),
    Layer.provide(Database.layer({ filename: databasePath, migrationsFolder })),
    Layer.merge(RpcSerialization.layerJson),
    Layer.merge(
      NodeHttpServer.layerServer(() => Http.createServer(), {
        host: "127.0.0.1",
        port: 0,
        gracefulShutdownTimeout: "1 second",
      }),
    ),
  );
};

export const listen = Effect.gen(function* () {
  const rpc = yield* RpcServer.toHttpEffectWebsocket(Hub);
  const server = yield* HttpServer.HttpServer;
  if (!("port" in server.address)) return yield* Effect.die("Expected IPv4 loopback");
  const connection: Connection = {
    port: server.address.port,
    token: Crypto.randomBytes(32).toString("hex"),
  };

  yield* server.serve(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (
        request.url !== RPC_PATH ||
        request.method !== "GET" ||
        request.headers.upgrade?.toLowerCase() !== "websocket"
      ) {
        return HttpServerResponse.empty({ status: 404 });
      }
      // Browser sockets can offer a subprotocol without putting credentials in a URL.
      if (request.headers["sec-websocket-protocol"] !== connection.token) {
        return HttpServerResponse.empty({ status: 401 });
      }
      return yield* Effect.interruptible(rpc);
    }),
  );
  return connection;
});
