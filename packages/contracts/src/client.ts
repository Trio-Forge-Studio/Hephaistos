import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { Socket } from "effect/socket";
import * as Stream from "effect/Stream";

import { type Connection, type Conversation, Hub, type Message, rpcUrl } from "./index.ts";

const protocol = (connection: Connection) =>
  RpcClient.layerProtocolSocket().pipe(
    Layer.provide(RpcSerialization.layerJson),
    Layer.provide(Socket.layerWebSocket(rpcUrl(connection), { protocols: connection.token })),
    Layer.provide(Socket.layerWebSocketConstructorGlobal),
  );

export const connect = Effect.fn("Hub.connect")(function* (connection: Connection) {
  const services = yield* Layer.build(protocol(connection));
  const client = yield* RpcClient.make(Hub).pipe(Effect.provide(services));
  const watchThread = (...args: Parameters<typeof client.watchThread<false>>) =>
    client.watchThread(...args).pipe(
      Stream.mapAccum(
        (): ReadonlyArray<Message> => [],
        (previous, { append, messages, running, permission, before, earlierUsage }) => {
          const last = previous.at(-1);
          const updated =
            append && last
              ? previous.with(previous.length - 1, { ...last, text: last.text + append })
              : previous;
          const next = !updated.length
            ? messages
            : messages.length
              ? updated.concat(messages)
              : updated;
          const conversation: Conversation = {
            messages: next,
            running,
            permission,
            before,
            ...(earlierUsage ? { earlierUsage } : {}),
          };
          return [next, [conversation]];
        },
      ),
    );
  return { ...client, watchThread };
});
