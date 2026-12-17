import { Context, Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSecurity,
} from "effect/http-api";

export const CloudUserId = Schema.String.pipe(Schema.brand("CloudUserId"));
export const CloudUser = Schema.Struct({
  id: CloudUserId,
  email: Schema.String,
  name: Schema.String,
});
export type CloudUser = typeof CloudUser.Type;

export class CurrentUser extends Context.Service<CurrentUser, CloudUser>()(
  "@rofoundry/cloud/CurrentUser",
) {}

export class Unauthorized extends Schema.TaggedError<Unauthorized>()(
  "Unauthorized",
  {},
  { httpApiStatus: 401 },
) {}

export class Authentication extends HttpApiMiddleware.Service<
  Authentication,
  { provides: CurrentUser }
>()("@rofoundry/cloud/Authentication", {
  security: { bearer: HttpApiSecurity.bearer },
  error: Unauthorized,
}) {}

export const CloudApi = HttpApi.make("CloudApi").add(
  HttpApiGroup.make("cloud").add(
    HttpApiEndpoint.get("config", "/v1/config", {
      success: Schema.Struct({ turnstileSiteKey: Schema.NonEmptyString }),
    }),
    HttpApiEndpoint.get("health", "/v1/health", {
      success: Schema.Struct({ status: Schema.Literal("ok") }),
    }),
    HttpApiEndpoint.get("me", "/v1/me", { success: CloudUser }).middleware(Authentication),
  ),
);
