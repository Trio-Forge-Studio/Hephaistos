import { Response } from "miniflare";
import { post, signInFlow } from "./flow.ts";
import { Schema } from "effect";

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
  const email = "desktop@example.com";
  let count = 0;
  await signInFlow(origin, email, async (address) => {
    expect(messages).toHaveLength(++count);
    const message = messages.at(-1);
    expect(message).toMatchObject({
      url: "https://api.resend.com/emails",
      method: "POST",
      authorization: `Bearer ${key}`,
      body: { from, to: address },
    });
    return Schema.decodeUnknownSync(Schema.Struct({ text: Schema.String }))(message?.body).text;
  });

  const name = "Desktop";
  const password = crypto.randomUUID();
  const reset = { email, redirectTo: "/reset-password" };
  fail = true;
  const failed = await post(origin, "sign-up/email", {
    name,
    email: "failed@example.com",
    password,
  });
  expect(failed.status).toBe(502);
  expect(await failed.json()).toMatchObject({
    message: expect.stringContaining("delivery failed"),
  });
  expect((await post(origin, "request-password-reset", reset)).status).toBe(502);
  fail = false;
  expect(
    (await post(origin, "send-verification-email", { email: "failed@example.com" })).status,
  ).toBe(200);
  expect(messages.at(-1)?.body).toMatchObject({
    to: "failed@example.com",
    text: expect.stringContaining("callbackURL=%2Fdevice"),
  });
}, 60000);
