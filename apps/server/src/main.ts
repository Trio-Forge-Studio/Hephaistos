import * as Path from "node:path";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Server from "./Server.ts";

const services = Layer.unwrap(
  Effect.gen(function* () {
    const home = yield* Config.NonEmptyString("HEPHAISTOS_HOME");
    return Server.layer(home, Path.resolve(__dirname, "../drizzle"));
  }),
);

const program = Effect.gen(function* () {
  const connection = yield* Server.listen;
  yield* Effect.callback<void>((resume) => {
    if (!process.connected || !process.send) return resume(Effect.die("Missing launcher IPC"));
    const stop = () => resume(Effect.void);
    process.once("disconnect", stop);
    process.send(connection, (error) => {
      if (error) resume(Effect.die(error));
    });
    return Effect.sync(() => process.removeListener("disconnect", stop));
  });
});

program.pipe(Effect.scoped, Effect.provide(services), NodeRuntime.runMain);
