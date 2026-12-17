import { emailLink, post, signInFlow, testCaptcha } from "./flow.ts";

import { expect, test } from "vitest";
import { localSite, startLocal } from "./local.ts";

test.for(["cloudflare", "resend"] as const)(
  "a desktop device can exchange an approved code for a bearer session with %s email",
  { timeout: 60000 },
  async (provider, { onTestFinished }) => {
    const from = "accounts@example.com";
    const messages: { from: string; to: string; subject: string; text: string }[] = [];
    let fail = false;
    const worker = await startLocal(
      crypto.randomUUID(),
      from,
      (mail) => {
        messages.push(mail);
        if (fail) throw new Error("refused");
      },
      provider,
    );
    onTestFinished(() => worker.dispose());
    const { origin } = await worker.ready;
    const email = "desktop@example.com";
    let count = 0;
    await signInFlow(origin, localSite, email, async (address) => {
      expect(messages).toHaveLength(++count);
      const message = messages.at(-1);
      expect(message).toMatchObject({ from, to: address });
      return message?.text ?? "";
    });

    const name = "Desktop";
    const password = crypto.randomUUID();
    const reset = { email, redirectTo: "/reset-password" };
    fail = true;
    const failed = await post(
      origin,
      "sign-up/email",
      {
        name,
        email: "failed@example.com",
        password,
      },
      testCaptcha,
    );
    expect(failed.status).toBe(502);
    expect(await failed.json()).toMatchObject({
      message: expect.stringContaining("delivery failed"),
    });
    expect((await post(origin, "request-password-reset", reset, testCaptcha)).status).toBe(502);
    fail = false;
    expect(
      (await post(origin, "send-verification-email", { email: "failed@example.com" }, testCaptcha))
        .status,
    ).toBe(200);
    expect(messages.at(-1)).toMatchObject({
      to: "failed@example.com",
    });
    expect(emailLink(origin, messages.at(-1)?.text ?? "").searchParams.get("callbackURL")).toBe(
      localSite + "/sign-in?verified=1",
    );
  },
);

test("Turnstile protects sign-up and email requests but leaves sign-in open", async ({
  onTestFinished,
}) => {
  const messages: string[] = [];
  const worker = await startLocal(crypto.randomUUID(), "local@example.com", ({ to }) => {
    messages.push(to);
  });
  onTestFinished(() => worker.dispose());
  const { origin } = await worker.ready;
  const user = { name: "Player", email: "player@example.com", password: crypto.randomUUID() };
  await Promise.all(
    ["sign-up/email", "request-password-reset", "send-verification-email"].map(async (path) => {
      const response = await post(origin, path, user);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: "MISSING_RESPONSE" });
    }),
  );
  expect(messages).toEqual([]);
  expect((await post(origin, "sign-up/email", user, testCaptcha)).status).toBe(200);
  expect(messages).toEqual([user.email]);
  const signin = await post(origin, "sign-in/email", user);
  expect(await signin.json()).toMatchObject({ code: "EMAIL_NOT_VERIFIED" });
}, 60000);

test("only the site can read auth and public config across origins", async ({ onTestFinished }) => {
  const worker = await startLocal(crypto.randomUUID(), "local@example.com", () => {});
  onTestFinished(() => worker.dispose());
  const { origin } = await worker.ready;
  await Promise.all(
    [origin + "/api/auth/get-session", origin + "/v1/config"].flatMap((path) =>
      ["GET", "OPTIONS"].map(async (method) => {
        const response = await fetch(path, { method, headers: { origin: localSite } });
        expect(response.status).toBe(method === "GET" ? 200 : 204);
        expect(response.headers.get("vary")).toContain("Origin");
        expect(response.headers.get("access-control-allow-origin")).toBe(localSite);
        expect(response.headers.get("access-control-allow-credentials")).toBe("true");
        expect(response.headers.get("access-control-allow-methods")).toBe("GET, POST");
        expect(response.headers.get("access-control-allow-headers")).toBe(
          "Content-Type, x-captcha-response",
        );
        const other = await fetch(path, {
          method,
          headers: { origin: "https://other.example.com" },
        });
        expect(other.headers.get("vary")).toContain("Origin");
        expect(
          [...other.headers.keys()].filter((name) => name.startsWith("access-control-")),
        ).toEqual([]);
      }),
    ),
  );
  expect(await (await fetch(origin + "/v1/config")).json()).toEqual({
    turnstileSiteKey: "1x00000000000000000000AA",
  });
  expect((await fetch(origin + "/device")).status).toBe(404);
  expect((await fetch(origin + "/reset-password")).status).toBe(404);
  const health = await fetch(origin + "/v1/health", { headers: { origin: localSite } });
  expect(health.headers.has("access-control-allow-origin")).toBe(false);
}, 60000);
