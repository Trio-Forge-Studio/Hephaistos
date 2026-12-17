import * as Alchemist from "alchemy/Alchemist";
import { Effect, Logger } from "effect";
import stack, { preview } from "../alchemy.run.ts";

// Removes a pull request's stage: its Worker, its database and its state. Any other stage is refused.
const stage = process.env.ALCHEMY_STAGE ?? "";
if (!preview(stage))
  throw new Error(`This script removes only pr-<number> stages, not "${stage}".`);
await Effect.runPromise(
  Effect.gen(function* () {
    yield* Alchemist.apply(yield* Alchemist.plan({ operation: "destroy", stack, stage }));
  }).pipe(Effect.scoped, Effect.provide([Alchemist.layer(), Logger.layer([])])),
);
console.log(`Cloud destroy: removed ${stage}`);
