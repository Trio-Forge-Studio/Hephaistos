import { Response } from "miniflare";
import { setTimeout as delay } from "node:timers/promises";
import { Schema } from "effect";
import { CloudUser } from "@hephaistos/contracts/cloud";
import { expect, test, vi } from "vitest";
import { startLocal } from "./local.ts";

test("test stages refuse real recipients before contacting Resend", async ({ onTestFinished }) => {
  vi.stubEnv("EMAIL_AUDIENCE", "test");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const recipients: string[] = [];
  const worker = await startLocal(
    crypto.randomUUID(),
    crypto.randomUUID(),
    "accounts@example.com",
    async (request) => {
      const { to } = Schema.decodeUnknownSync(Schema.Struct({ to: Schema.String }))(
        await request.json(),
      );
      recipients.push(to);
      return Response.json({ id: crypto.randomUUID() });
    },
  );
  onTestFinished(() => worker.dispose());
  const { origin } = await worker.ready;
  const signup = (email: string) =>
    fetch(origin + "/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ email, name: "Desktop", password: crypto.randomUUID() }),
    });
  expect((await signup("desktop@example.com")).status).toBe(502);
  expect(recipients).toEqual([]);
  expect((await signup("delivered+x@resend.dev")).status).toBe(200);
  expect(recipients).toEqual(["delivered+x@resend.dev"]);
}, 60000);

test("a desktop device can exchange an approved code for a bearer session", async ({
  onTestFinished,
}) => {
  const key = crypto.randomUUID();
  const from = "accounts@example.com";
  const messages: { url: string; method: string; authorization: string | null; body: unknown }[] =
    [];
  let fail = false;
  const worker = await startLocal(crypto.randomUUID(), key, from, async (request) => {
    messages.push({
      url: request.url,
      method: request.method,
      authorization: request.headers.get("authorization"),
      body: await request.json(),
    });
    return new Response("{}", { status: fail ? 503 : 200 });
  });
  onTestFinished(() => worker.dispose());
  const { origin } = await worker.ready;
  const get = (path: string, headers = {}) => fetch(origin + path, { headers });
  const post = (path: string, body: object, cookie = "") =>
    fetch(origin + "/api/auth/" + path, {
      method: "POST",
      headers: { origin, cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  expect(await (await get("/v1/health")).json()).toEqual({ status: "ok" });
  const rejected = await post("device/code", { client_id: "unknown" });
  expect(rejected.status).toBe(400);
  expect(await rejected.json()).toMatchObject({ error: "invalid_client" });

  const client_id = "hephaistos-desktop";
  const issue = async () => {
    const issued = await post("device/code", { client_id });
    expect(issued.status).toBe(200);
    return Schema.decodeUnknownSync(
      Schema.Struct({
        user_code: Schema.String,
        device_code: Schema.String,
        verification_uri_complete: Schema.String,
        interval: Schema.Finite,
      }),
    )(await issued.json());
  };
  const { user_code, device_code, verification_uri_complete, interval } = await issue();
  const page = new URL(verification_uri_complete);
  expect(page.origin).toBe(origin);
  expect(page.pathname).toBe("/device");
  expect(page.searchParams.get("user_code")).toBe(user_code);
  const device = await fetch(page);
  const html = await device.text();
  expect(html).toContain("Approve");
  expect(html).toContain("Forgot password?");
  expect(html).toContain("Resend verification");

  const email = "desktop@example.com";
  const name = "Desktop";
  const password = crypto.randomUUID();
  const link = (index: number) => {
    expect(messages).toHaveLength(index + 1);
    expect(messages[index]).toMatchObject({
      url: "https://api.resend.com/emails",
      method: "POST",
      authorization: `Bearer ${key}`,
      body: { from, to: email },
    });
    const { text } = Schema.decodeUnknownSync(Schema.Struct({ text: Schema.String }))(
      messages[index]?.body,
    );
    const url = new URL(text.match(/https?:\/\/\S+/)?.[0] ?? "");
    expect(url.origin).toBe(origin);
    return url;
  };
  const callbackURL = page.pathname + page.search;
  const signup = await post("sign-up/email", { email, name, password, callbackURL });
  expect(signup.status).toBe(200);
  const { user } = Schema.decodeUnknownSync(Schema.Struct({ user: CloudUser }))(
    await signup.json(),
  );
  expect(signup.headers.has("set-cookie")).toBe(false);
  const verification = link(0);
  const unverified = await post("sign-in/email", { email, password });
  expect(unverified.status).toBe(403);
  expect(await unverified.json()).toMatchObject({ code: "EMAIL_NOT_VERIFIED" });
  expect((await post("device/approve", { userCode: user_code })).status).toBe(401);
  const verified = await fetch(verification);
  expect(verified.url).toBe(page.href);
  expect(verified.status).toBe(200);
  const signin = await post("sign-in/email", { email, password });
  expect(signin.status).toBe(200);
  const cookie = signin.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  expect(cookie).not.toBe("");

  await Promise.all(
    [{}, { cookie }, { cookie, authorization: "Bearer invalid" }].map(async (headers) => {
      const response = await get("/v1/me", headers);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ _tag: "Unauthorized" });
    }),
  );
  const poll = (code: string) =>
    post("device/token", {
      client_id,
      device_code: code,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    });
  expect(await (await poll(device_code)).json()).toMatchObject({ error: "authorization_pending" });
  const claim = await get("/api/auth/device" + page.search, { cookie });
  expect(await claim.json()).toMatchObject({ client_id, status: "pending" });
  const approval = await post("device/approve", { userCode: user_code }, cookie);
  expect(approval.status).toBe(200);

  const denied = await issue();
  const review = await get("/api/auth/device" + new URL(denied.verification_uri_complete).search, {
    cookie,
  });
  expect(review.status).toBe(200);
  expect((await post("device/deny", { userCode: denied.user_code }, cookie)).status).toBe(200);
  expect(await (await poll(denied.device_code)).json()).toMatchObject({ error: "access_denied" });
  await delay(interval * 1000);
  const token = await poll(device_code);
  expect(token.status).toBe(200);
  const { access_token } = Schema.decodeUnknownSync(Schema.Struct({ access_token: Schema.String }))(
    await token.json(),
  );
  const me = await get("/v1/me", { authorization: `Bearer ${access_token}` });
  expect(me.status).toBe(200);
  expect(await me.json()).toEqual({ id: user.id, email, name });

  const reset = { email, redirectTo: "/reset-password" + page.search };
  expect((await post("request-password-reset", reset)).status).toBe(200);
  const form = await fetch(link(1));
  const destination = new URL(form.url);
  expect(destination.pathname).toBe("/reset-password");
  expect(destination.searchParams.get("user_code")).toBe(user_code);
  expect(form.headers.get("content-security-policy")).toBe(
    device.headers.get("content-security-policy"),
  );
  expect(form.headers.get("referrer-policy")).toBe("no-referrer");
  expect(await form.text()).toContain("New password");
  const newPassword = crypto.randomUUID();
  const change = await post("reset-password", {
    token: destination.searchParams.get("token"),
    newPassword,
  });
  expect(change.status).toBe(200);
  expect((await post("sign-in/email", { email, password })).status).toBe(401);
  expect((await post("sign-in/email", { email, password: newPassword })).status).toBe(200);

  fail = true;
  const failed = await post("sign-up/email", { name, email: "failed@example.com", password });
  expect(failed.status).toBe(502);
  expect(await failed.json()).toMatchObject({
    message: expect.stringContaining("delivery failed"),
  });
  expect((await post("request-password-reset", reset)).status).toBe(502);
  fail = false;
  expect((await post("send-verification-email", { email: "failed@example.com" })).status).toBe(200);
  expect(messages.at(-1)?.body).toMatchObject({
    to: "failed@example.com",
    text: expect.stringContaining("callbackURL=%2Fdevice"),
  });
}, 60000);
