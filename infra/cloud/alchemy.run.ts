import { main, compatibility, migrations } from "./runtime.ts";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Config, ConfigProvider, Effect, Layer, Schema } from "effect";

export const invalidStage = new Config.ConfigError(
  new ConfigProvider.SourceError({
    message: "ALCHEMY_STAGE must be staging, prod or a personal dev_ stage",
  }),
);
export const deployed = (stage: string) => stage === "staging" || stage === "prod";
const secret = (key: string) => Config.schema(Schema.Redacted(Schema.NonEmptyString), key);

export default Alchemy.Stack(
  "Rofoundry",
  {
    providers: Cloudflare.providers(),
    state: Layer.unwrap(
      Effect.map(Alchemy.Stage, (stage) =>
        deployed(stage) ? Cloudflare.state() : Alchemy.inMemoryState(),
      ),
    ),
  },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    if (!deployed(stage) && !stage.startsWith("dev_")) return yield* Effect.fail(invalidStage);
    const env = {
      BETTER_AUTH_SECRET: yield* secret("BETTER_AUTH_SECRET"),
      BASE_URL: yield* Config.NonEmptyString("BASE_URL"),
      EMAIL_FROM: yield* Config.NonEmptyString("EMAIL_FROM"),
    };
    const provider = yield* Config.schema(
      Schema.Literals(["cloudflare", "resend"]),
      "EMAIL_PROVIDER",
    );
    const email =
      provider === "resend"
        ? { RESEND_API_KEY: yield* secret("RESEND_API_KEY") }
        : { EMAIL: yield* Cloudflare.Email.SendEmail("EMAIL") };
    const DB = yield* Cloudflare.D1.Database("Auth", {
      name: `rofoundry-auth-${stage}`,
      migrations,
    });
    const worker = yield* Cloudflare.Worker("Cloud", {
      name: `rofoundry-cloud-${stage}`,
      main,
      compatibility,
      dev: { host: "127.0.0.1", port: 0 },
      env: { ...env, ...email, EMAIL_PROVIDER: provider, DB },
    });
    return { url: worker.url };
  }),
);
