import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { Socket } from "effect/socket";

import { type Connection, Hub, rpcUrl } from "./index.ts";

const protocol = (connection: Connection) =>
  RpcClient.layerProtocolSocket().pipe(
    Layer.provide(RpcSerialization.layerJson),
    Layer.provide(Socket.layerWebSocket(rpcUrl(connection), { protocols: connection.token })),
    Layer.provide(Socket.layerWebSocketConstructorGlobal),
  );

export const connect = Effect.fn("Hub.connect")(function* (connection: Connection) {
  const services = yield* Layer.build(protocol(connection));
  return yield* RpcClient.make(Hub).pipe(Effect.provide(services));
});
