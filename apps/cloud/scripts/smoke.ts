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
  const page = (path: string, label: string) =>
    step("GET " + path, async () => {
      const response = await fetch(origin + path, { redirect: "error" });
      assert.equal(response.status, 200);
      assert((await response.text()).includes(label));
    });
  await page("/device", "Approve");
  await page("/reset-password", "New password");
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
    const code = await issueCode(origin);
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
    // The Worker answers 502 when Cloudflare refuses the message.
    await step("account password reset email", async () => {
      const reset = await post(origin, "request-password-reset", {
        email,
        redirectTo: "/reset-password",
      });
      assert.equal(reset.status, 200);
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
