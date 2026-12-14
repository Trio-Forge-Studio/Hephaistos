import { main, compatibility, migrations } from "./runtime.ts";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Config, Effect } from "effect";

export default Alchemy.Stack(
  "Hephaistos",
  {
    providers: Cloudflare.providers(),
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    const DB = yield* Cloudflare.D1.Database("Auth", { migrations });
    const worker = yield* Cloudflare.Worker("Cloud", {
      main,
      compatibility,
      env: { DB, BETTER_AUTH_SECRET: yield* Config.Redacted("BETTER_AUTH_SECRET") },
    });
    return { url: worker.url };
  }),
);
