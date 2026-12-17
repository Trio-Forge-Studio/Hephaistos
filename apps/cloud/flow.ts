import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { Schema } from "effect";
import { CloudUser, Unauthorized } from "@rofoundry/contracts/cloud";

export class CheckFailed extends Schema.TaggedError<CheckFailed>()("CheckFailed", {
  message: Schema.String,
}) {}

export async function step<A>(name: string, run: () => Promise<A>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof CheckFailed) throw error;
    throw new CheckFailed({ message: name });
  }
}

export function post(origin: string, path: string, body: object, cookie = "") {
  return fetch(origin + "/api/auth/" + path, {
    method: "POST",
    headers: { origin, cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
  });
}

export function health(origin: string) {
  return step("GET /v1/health", async () => {
    const response = await fetch(origin + "/v1/health");
    assert.equal(response.status, 200);
    Schema.decodeUnknownSync(Schema.Struct({ status: Schema.Literal("ok") }))(
      await response.json(),
      { onExcessProperty: "error" },
    );
  });
}

export function unauthorized(origin: string, headers = {}) {
  return step("GET /v1/me without a valid bearer", async () => {
    const response = await fetch(origin + "/v1/me", { headers });
    assert.equal(response.status, 401);
    Schema.decodeUnknownSync(Unauthorized)(await response.json(), { onExcessProperty: "error" });
  });
}

export async function me(origin: string, token: string) {
  const response = await fetch(origin + "/v1/me", {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);
  return Schema.decodeUnknownSync(CloudUser)(await response.json(), { onExcessProperty: "error" });
}

export function emailLink(origin: string, text: string) {
  const url = new URL(text.match(/https?:\/\/\S+/)?.[0] ?? "");
  if (url.origin !== origin) throw new CheckFailed({ message: "emailed link origin" });
  return url;
}

const client_id = "rofoundry-desktop";

export function issueCode(origin: string) {
  return step("issue device code", async () => {
    const issued = await post(origin, "device/code", { client_id });
    assert.equal(issued.status, 200);
    const code = Schema.decodeUnknownSync(
      Schema.Struct({
        user_code: Schema.String,
        device_code: Schema.String,
        verification_uri_complete: Schema.String,
        interval: Schema.Finite,
      }),
    )(await issued.json());
    const page = new URL(code.verification_uri_complete);
    assert.equal(page.origin, origin);
    assert.equal(page.pathname, "/device");
    assert.equal(page.searchParams.get("user_code"), code.user_code);
    return { ...code, page };
  });
}

export function pollToken(origin: string, device_code: string) {
  return post(origin, "device/token", {
    client_id,
    device_code,
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
  });
}

export function approve(origin: string, code: { user_code: string; page: URL }, cookie: string) {
  return step("approve device", async () => {
    const claim = await fetch(origin + "/api/auth/device" + code.page.search, {
      headers: { cookie },
    });
    Schema.decodeUnknownSync(
      Schema.Struct({ client_id: Schema.Literal(client_id), status: Schema.Literal("pending") }),
    )(await claim.json());
    assert.equal(
      (await post(origin, "device/approve", { userCode: code.user_code }, cookie)).status,
      200,
    );
  });
}

export function approvedToken(origin: string, device_code: string) {
  return step("approved token poll", async () => {
    const response = await pollToken(origin, device_code);
    assert.equal(response.status, 200);
    return Schema.decodeUnknownSync(Schema.Struct({ access_token: Schema.String }))(
      await response.json(),
    ).access_token;
  });
}

export function sessionCookie(response: Response) {
  const value = response.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .join("; ");
  assert(value);
  return value;
}

export async function signInFlow(
  origin: string,
  email: string,
  newest: (address: string) => Promise<string>,
) {
  const auth = (path: string, body: object, cookie = "") => post(origin, path, body, cookie);
  await health(origin);
  await step("reject unknown client", async () => {
    const rejected = await auth("device/code", { client_id: "unknown" });
    assert.equal(rejected.status, 400);
    Schema.decodeUnknownSync(Schema.Struct({ error: Schema.Literal("invalid_client") }))(
      await rejected.json(),
    );
  });

  const issued = await issueCode(origin);
  const { user_code, device_code, page, interval } = issued;
  const device = await step("GET /device", async () => {
    const response = await fetch(page);
    const html = await response.text();
    for (const label of ["Approve", "Forgot password?", "Resend verification"])
      assert(html.includes(label));
    return response;
  });

  const name = "Desktop";
  const password = crypto.randomUUID();
  const user = await step("sign-up", async () => {
    const signup = await auth("sign-up/email", {
      email,
      name,
      password,
      callbackURL: page.pathname + page.search,
    });
    assert.equal(signup.status, 200);
    assert(!signup.headers.has("set-cookie"));
    return Schema.decodeUnknownSync(Schema.Struct({ user: CloudUser }))(await signup.json()).user;
  });
  const verification = await step("read verification email", async () =>
    emailLink(origin, await newest(email)),
  );
  await step("reject unverified sign-in", async () => {
    const unverified = await auth("sign-in/email", { email, password });
    assert.equal(unverified.status, 403);
    Schema.decodeUnknownSync(Schema.Struct({ code: Schema.Literal("EMAIL_NOT_VERIFIED") }))(
      await unverified.json(),
    );
  });
  await step("reject anonymous approval", async () => {
    assert.equal((await auth("device/approve", { userCode: user_code })).status, 401);
  });
  await step("verify email", async () => {
    const verified = await fetch(verification);
    assert.equal(verified.url, page.href + "&verified=1");
    assert.equal(verified.status, 200);
    assert((await verified.text()).includes("Email verified."));
  });
  const cookie = await step("verified sign-in", async () => {
    const signin = await auth("sign-in/email", { email, password });
    assert.equal(signin.status, 200);
    return sessionCookie(signin);
  });
  await unauthorized(origin);
  await unauthorized(origin, { cookie });
  await unauthorized(origin, { cookie, authorization: "Bearer invalid" });

  const poll = (code: string) => pollToken(origin, code);
  await step("pending token poll", async () => {
    Schema.decodeUnknownSync(Schema.Struct({ error: Schema.Literal("authorization_pending") }))(
      await (await poll(device_code)).json(),
    );
  });
  await approve(origin, issued, cookie);
  const denied = await issueCode(origin);
  await step("deny device", async () => {
    const review = await fetch(origin + "/api/auth/device" + denied.page.search, {
      headers: { cookie },
    });
    assert.equal(review.status, 200);
    assert.equal((await auth("device/deny", { userCode: denied.user_code }, cookie)).status, 200);
    Schema.decodeUnknownSync(Schema.Struct({ error: Schema.Literal("access_denied") }))(
      await (await poll(denied.device_code)).json(),
    );
  });
  await delay(interval * 1000);
  const token = await approvedToken(origin, device_code);
  await step("GET /v1/me with device token", async () => {
    assert.deepEqual(await me(origin, token), { id: user.id, email, name });
  });

  await step("request password reset", async () => {
    const reset = { email, redirectTo: "/reset-password" + page.search };
    assert.equal((await auth("request-password-reset", reset)).status, 200);
  });
  const resetToken = await step("open password reset email", async () => {
    const form = await fetch(emailLink(origin, await newest(email)));
    const destination = new URL(form.url);
    assert.equal(destination.origin, origin);
    assert.equal(destination.pathname, "/reset-password");
    assert.equal(destination.searchParams.get("user_code"), user_code);
    assert.equal(
      form.headers.get("content-security-policy"),
      device.headers.get("content-security-policy"),
    );
    assert.equal(form.headers.get("referrer-policy"), "no-referrer");
    assert((await form.text()).includes("New password"));
    return destination.searchParams.get("token");
  });
  const newPassword = crypto.randomUUID();
  await step("reset password", async () => {
    assert.equal((await auth("reset-password", { token: resetToken, newPassword })).status, 200);
  });
  await step("reject old password", async () => {
    assert.equal((await auth("sign-in/email", { email, password })).status, 401);
  });
  await step("sign in with new password", async () => {
    assert.equal((await auth("sign-in/email", { email, password: newPassword })).status, 200);
  });
}
