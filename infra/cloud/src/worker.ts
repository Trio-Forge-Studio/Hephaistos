import {
  Authentication,
  CloudApi,
  CloudUserId,
  CurrentUser,
  Unauthorized,
} from "@hephaistos/contracts/cloud";
import { betterAuth } from "better-auth/minimal";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer } from "better-auth/plugins/bearer";
import { deviceAuthorization } from "better-auth/plugins/device-authorization";
import { drizzle } from "drizzle-orm/d1";
import { Effect, Layer, Redacted } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { devicePage } from "./device.ts";
import * as schema from "./schema.ts";

interface Env {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
}

function makeAuth(env: Env, baseURL: string) {
  return betterAuth({
    baseURL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(drizzle(env.DB), { provider: "sqlite", schema }),
    emailAndPassword: { enabled: true },
    plugins: [
      deviceAuthorization({
        verificationUri: "/device",
        validateClient: (id) => id === "hephaistos-desktop",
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

export default {
  async fetch(request: Request, env: Env) {
    const { pathname, origin } = new URL(request.url);
    if (pathname === "/device" && request.method === "GET") {
      return new Response(devicePage, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy":
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'",
          "Referrer-Policy": "no-referrer",
        },
      });
    }
    const auth = makeAuth(env, origin);
    if (pathname.startsWith("/api/auth/")) return auth.handler(request);
    const router = api(auth);
    try {
      return await router.handler(request);
    } finally {
      await router.dispose();
    }
  },
};
