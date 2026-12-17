import {
  Authentication,
  CloudApi,
  CloudUserId,
  CurrentUser,
  Unauthorized,
} from "@rofoundry/contracts/cloud";
import { telemetryPath } from "@rofoundry/contracts/telemetry";
import { betterAuth } from "better-auth/minimal";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer } from "better-auth/plugins/bearer";
import { deviceAuthorization } from "better-auth/plugins/device-authorization";
import { drizzle } from "drizzle-orm/d1";
import { Effect, Layer, Redacted } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { devicePage, resetPage } from "./device.ts";
import { delivery, sendEmail, type EmailEnv } from "./email.ts";
import { withTracing } from "./observability.ts";
import * as schema from "./schema.ts";
import { postTelemetry, type TelemetryEnv } from "./telemetry.ts";

interface Env extends EmailEnv, TelemetryEnv {
  BASE_URL: string;
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
}

function makeAuth(env: Env) {
  return betterAuth({
    baseURL: new URL(env.BASE_URL).origin,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(drizzle(env.DB), { provider: "sqlite", schema }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      sendResetPassword: ({ user, url }) => {
        const link = new URL(url);
        if (!link.searchParams.get("callbackURL"))
          link.searchParams.set("callbackURL", "/reset-password");
        return sendEmail(env, user.email, "Reset your Rofoundry password", link.href);
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: ({ user, url }) => {
        const link = new URL(url);
        const callback = link.searchParams.get("callbackURL");
        const page = new URL(!callback || callback === "/" ? "/device" : callback, link.origin);
        page.searchParams.set("verified", "1");
        link.searchParams.set("callbackURL", page.pathname + page.search);
        return sendEmail(env, user.email, "Verify your Rofoundry email", link.href);
      },
    },
    plugins: [
      deviceAuthorization({
        verificationUri: "/device",
        validateClient: (id) => id === "rofoundry-desktop",
      }),
      bearer(),
    ],
  });
}

const handlers = HttpApiBuilder.group(CloudApi, "cloud", (group) =>
  group
    .handle("health", () => Effect.succeed({ status: "ok" as const }))
    .handle("me", () => Effect.service(CurrentUser)),
);

function api(auth: ReturnType<typeof makeAuth>) {
  const authentication = Layer.succeed(
    Authentication,
    Authentication.of({
      bearer: Effect.fn(function* (next, { credential }) {
        const token = Redacted.value(credential);
        if (!token) return yield* new Unauthorized();
        const session = yield* Effect.promise(() =>
          auth.api.getSession({
            headers: { authorization: `Bearer ${token}` },
          }),
        );
        if (!session) return yield* new Unauthorized();
        const { id, email, name } = session.user;
        return yield* Effect.provideService(next, CurrentUser, {
          id: CloudUserId.make(id),
          email,
          name,
        });
      }),
    }),
  );
  return HttpRouter.toWebHandler(
    HttpApiBuilder.layer(CloudApi).pipe(
      Layer.provide(handlers),
      Layer.provide(authentication),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  );
}

let auth: ReturnType<typeof makeAuth>;
let router: ReturnType<typeof api>;

export default {
  fetch: withTracing(async (request: Request, env: Env) => {
    const { pathname } = new URL(request.url);
    if (pathname === telemetryPath && request.method === "POST") return postTelemetry(request, env);
    if ((pathname === "/device" || pathname === "/reset-password") && request.method === "GET") {
      return new Response(pathname === "/device" ? devicePage : resetPage, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy":
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'",
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        },
      });
    }
    auth ??= makeAuth(env);
    if (pathname.startsWith("/api/auth/")) {
      const result = { failed: false };
      const response = await delivery.run(result, () => auth.handler(request));
      return result.failed
        ? Response.json({ message: "Email delivery failed. Please try again." }, { status: 502 })
        : response;
    }
    router ??= api(auth);
    return router.handler(request);
  }),
};
