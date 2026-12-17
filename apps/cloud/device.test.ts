import { post, signInFlow } from "./flow.ts";

import { expect, test } from "vitest";
import { startLocal } from "./local.ts";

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
    await signInFlow(origin, email, async (address) => {
      expect(messages).toHaveLength(++count);
      const message = messages.at(-1);
      expect(message).toMatchObject({ from, to: address });
      return message?.text ?? "";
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
    expect(messages.at(-1)).toMatchObject({
      to: "failed@example.com",
      text: expect.stringContaining("callbackURL=%2Fdevice"),
    });
  },
);
