import {
  Authentication,
  CloudApi,
  CloudUserId,
  CurrentUser,
  purchasePath,
  Unauthorized,
} from "@rofoundry/contracts/cloud";
import { telemetryPath } from "@rofoundry/contracts/telemetry";
import { betterAuth } from "better-auth/minimal";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { captcha } from "better-auth/plugins/captcha";
import { bearer } from "better-auth/plugins/bearer";
import { deviceAuthorization } from "better-auth/plugins/device-authorization";
import { drizzle } from "drizzle-orm/d1";
import { Effect, Layer, Redacted } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { stripeWebhookPath } from "../runtime.ts";
import { purchaseStatus, startPurchase, stripeWebhook, type BillingEnv } from "./billing.ts";
import { delivery, sendEmail, type EmailEnv } from "./email.ts";
import { withTracing } from "./observability.ts";
import * as schema from "./schema.ts";
import { resetPassword, verifyEmail } from "./templates.ts";
import { postTelemetry, type TelemetryEnv } from "./telemetry.ts";

interface Env extends EmailEnv, TelemetryEnv, BillingEnv {
  BASE_URL: string;
  SITE_URL: string;
  TURNSTILE_SITE_KEY: string;
  TURNSTILE_SECRET_KEY: string;
  BETTER_AUTH_SECRET: string;
}

function makeAuth(env: Env) {
  return betterAuth({
    baseURL: new URL(env.BASE_URL).origin,
    trustedOrigins: [env.SITE_URL],
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(drizzle(env.DB), { provider: "sqlite", schema }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      sendResetPassword: ({ user, url }) => {
        const link = new URL(url);
        const callback = link.searchParams.get("callbackURL") || "/reset-password";
        link.searchParams.set("callbackURL", new URL(callback, env.SITE_URL).href);
        return sendEmail(env, user.email, resetPassword(env.SITE_URL, link.href));
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: ({ user, url }) => {
        const link = new URL(url);
        const callback = link.searchParams.get("callbackURL");
        const page = new URL(!callback || callback === "/" ? "/sign-in" : callback, env.SITE_URL);
        page.searchParams.set("verified", "1");
        link.searchParams.set("callbackURL", page.href);
        return sendEmail(env, user.email, verifyEmail(env.SITE_URL, link.href));
      },
    },
    plugins: [
      captcha({
        provider: "cloudflare-turnstile",
        secretKey: env.TURNSTILE_SECRET_KEY,
        endpoints: ["/sign-up/email", "/request-password-reset", "/send-verification-email"],
      }),
      deviceAuthorization({
        verificationUri: env.SITE_URL + "/device",
        expiresIn: "10m",
        validateClient: (id) => id === "rofoundry-desktop",
      }),
      bearer(),
    ],
  });
}

function api(auth: ReturnType<typeof makeAuth>, turnstileSiteKey: string) {
  const handlers = HttpApiBuilder.group(CloudApi, "cloud", (group) =>
    group
      .handle("config", () => Effect.succeed({ turnstileSiteKey }))
      .handle("health", () => Effect.succeed({ status: "ok" as const }))
      .handle("me", () => Effect.service(CurrentUser)),
  );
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

async function purchase(request: Request, env: Env, auth: ReturnType<typeof makeAuth>) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return Response.json({ message: "Sign in to continue." }, { status: 401 });
  if (request.method === "GET") return Response.json(await purchaseStatus(env, session.user.id));
  if (request.method !== "POST") return new Response(null, { status: 405 });
  // Only the site starts a Checkout, so another origin cannot start one for the user.
  if (request.headers.get("Origin") !== env.SITE_URL) return new Response(null, { status: 403 });
  return startPurchase(env, session.user);
}

let auth: ReturnType<typeof makeAuth>;
let router: ReturnType<typeof api>;

export default {
  fetch: withTracing(async (request: Request, env: Env) => {
    const { pathname } = new URL(request.url);
    if (pathname === telemetryPath && request.method === "POST") return postTelemetry(request, env);
    if (pathname === stripeWebhookPath && request.method === "POST")
      return stripeWebhook(request, env);
    auth ??= makeAuth(env);
    router ??= api(auth, env.TURNSTILE_SITE_KEY);
    const isAuth = pathname.startsWith("/api/auth/");
    const isPurchase = pathname === purchasePath;
    if (!isAuth && !isPurchase && pathname !== "/v1/config") return router.handler(request);

    let reply: Response;
    if (request.method === "OPTIONS") {
      reply = new Response(null, { status: 204 });
    } else if (isAuth) {
      const result = { failed: false };
      const response = await delivery.run(result, () => auth.handler(request));
      reply = result.failed
        ? Response.json({ message: "Email delivery failed. Please try again." }, { status: 502 })
        : new Response(response.body, response);
    } else if (isPurchase) {
      reply = await purchase(request, env, auth);
    } else {
      reply = await router.handler(request);
    }
    reply.headers.append("Vary", "Origin");
    if (request.headers.get("Origin") === env.SITE_URL) {
      reply.headers.set("Access-Control-Allow-Origin", env.SITE_URL);
      reply.headers.set("Access-Control-Allow-Credentials", "true");
      reply.headers.set("Access-Control-Allow-Methods", "GET, POST");
      reply.headers.set("Access-Control-Allow-Headers", "Content-Type, x-captcha-response");
    }
    return reply;
  }),
};
