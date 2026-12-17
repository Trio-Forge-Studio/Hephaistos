import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { Schema } from "effect";
import {
  approve,
  approvedToken,
  CheckFailed,
  health,
  issueCode,
  me,
  post,
  sessionCookie,
  step,
  unauthorized,
} from "../flow.ts";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new CheckFailed({ message: "missing " + name });
  return value;
}

function signOut(origin: string, name: string, headers: Record<string, string>) {
  return step(name, async () => {
    const response = await fetch(origin + "/api/auth/sign-out", {
      method: "POST",
      headers: { origin, "content-type": "application/json", ...headers },
      body: "{}",
      redirect: "error",
    });
    assert.equal(response.status, 200);
    Schema.decodeUnknownSync(Schema.Struct({ success: Schema.Literal(true) }))(
      await response.json(),
    );
  });
}

try {
  const origin = new URL(required("BASE_URL")).origin;
  const email = required("SMOKE_EMAIL");
  const password = required("SMOKE_PASSWORD");
  await health(origin);
  const site = new URL(required("SITE_URL")).origin;
  await unauthorized(origin);
  const session = await step("account sign-in", async () => {
    const response = await post(origin, "sign-in/email", { email, password });
    assert.equal(response.status, 200);
    const { token } = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.NonEmptyString }))(
      await response.json(),
    );
    return { token, cookie: sessionCookie(response) };
  });
  try {
    await step("account GET /v1/me", async () => {
      assert.equal((await me(origin, session.token)).email, email);
    });
    const code = await issueCode(origin, site);
    await approve(origin, code, session.cookie);
    await delay(code.interval * 1000);
    const token = await approvedToken(origin, code.device_code);
    try {
      await step("device GET /v1/me", async () => {
        assert.equal((await me(origin, token)).email, email);
      });
    } finally {
      await signOut(origin, "device sign-out", { authorization: "Bearer " + token });
    }
    await step("password reset without Turnstile", async () => {
      const reset = await post(origin, "request-password-reset", { email });
      assert.equal(reset.status, 400);
      Schema.decodeUnknownSync(Schema.Struct({ code: Schema.Literal("MISSING_RESPONSE") }))(
        await reset.json(),
      );
    });
  } finally {
    await signOut(origin, "account sign-out", { cookie: session.cookie });
  }
} catch (error) {
  console.error(
    "Smoke check failed at",
    error instanceof CheckFailed ? error.message : "configuration",
  );
  process.exitCode = 1;
}
