import assert from "node:assert/strict";
import { CloudUser, PurchaseStatus, purchasePath } from "@rofoundry/contracts/cloud";
import { Schema } from "effect";
import { expect, test } from "vitest";
import { emailLink, post, sessionCookie, testCaptcha } from "./flow.ts";
import { fakeStripe } from "./fake-stripe.ts";
import { localSite, startLocal } from "./local.ts";

test(
  "a payment grants the license and a refund or lost dispute revokes it",
  { timeout: 60000 },
  async ({ onTestFinished }) => {
    const stripe = fakeStripe();
    const mail: string[] = [];
    const worker = await startLocal(
      crypto.randomUUID(),
      "accounts@example.com",
      ({ text }) => void mail.push(text),
      "cloudflare",
      {},
      localSite,
      stripe.local,
    );
    onTestFinished(() => worker.dispose());
    const { origin } = await worker.ready;

    const email = "buyer@example.com";
    const password = crypto.randomUUID();
    const signup = await post(
      origin,
      "sign-up/email",
      { email, name: "Buyer", password },
      testCaptcha,
    );
    expect(signup.status).toBe(200);
    const { user } = Schema.decodeUnknownSync(Schema.Struct({ user: CloudUser }))(
      await signup.json(),
    );
    await fetch(emailLink(origin, mail.at(-1) ?? ""), { redirect: "manual" });
    const cookie = sessionCookie(await post(origin, "sign-in/email", { email, password }));

    const purchase = (method = "GET", headers: Record<string, string> = {}) =>
      fetch(origin + purchasePath, { method, headers: { cookie, ...headers } });
    const status = async () =>
      Schema.decodeUnknownSync(PurchaseStatus)(await (await purchase()).json());
    const owned = async () => (await status()).owned;

    expect((await fetch(origin + purchasePath)).status).toBe(401);
    expect(await status()).toEqual({ open: true, owned: false });
    expect((await purchase("POST")).status).toBe(403);

    const started = await purchase("POST", { origin: localSite });
    expect(started.status).toBe(201);
    expect(await started.json()).toEqual({ url: stripe.state.session.url });
    const [created] = stripe.state.created;
    assert(created);
    const { params, idempotencyKey } = created;
    const entitlementId = params.get("metadata[entitlement_id]");
    expect(entitlementId).toBeTruthy();
    expect(idempotencyKey).toBe(entitlementId);
    expect(Object.fromEntries(params)).toMatchObject({
      mode: "payment",
      "managed_payments[enabled]": "true",
      "line_items[0][price]": stripe.local.priceId,
      "line_items[0][quantity]": "1",
      client_reference_id: user.id,
      customer_email: email,
      "payment_intent_data[metadata][entitlement_id]": entitlementId,
      success_url: `${localSite}/account?purchase=complete`,
      cancel_url: `${localSite}/account`,
    });

    const session = { id: stripe.state.session.id, object: "checkout.session" };
    const charge = { id: "ch_local", object: "charge", payment_intent: stripe.state.intent.id };
    const dispute = { id: "du_local", object: "dispute", payment_intent: stripe.state.intent.id };
    expect(
      (
        await stripe.deliver(
          origin,
          "evt_forged",
          "checkout.session.completed",
          session,
          "whsec_other",
        )
      ).status,
    ).toBe(400);

    // The buyer pays, and the dispute reaches the Worker before the completed session.
    expect(stripe.pay()).toBe(entitlementId);
    stripe.state.disputes = [{ id: "du_local", status: "needs_response" }];
    expect(
      (await stripe.deliver(origin, "evt_dispute", "charge.dispute.created", dispute)).status,
    ).toBe(200);
    expect(await owned()).toBe(false);
    expect(
      (await stripe.deliver(origin, "evt_paid", "checkout.session.completed", session)).status,
    ).toBe(200);
    expect(await owned()).toBe(false);

    stripe.state.disputes = [{ id: "du_local", status: "won" }];
    expect((await stripe.deliver(origin, "evt_won", "charge.dispute.closed", dispute)).status).toBe(
      200,
    );
    expect(await owned()).toBe(true);
    expect((await purchase("POST", { origin: localSite })).status).toBe(409);

    // A repeated event changes nothing and calls Stripe no more.
    const calls = stripe.state.calls.length;
    stripe.state.refunded = true;
    expect(
      (await stripe.deliver(origin, "evt_paid", "checkout.session.completed", session)).status,
    ).toBe(200);
    expect(stripe.state.calls).toHaveLength(calls);
    expect(await owned()).toBe(true);

    // Stripe is down: the event fails, and its redelivery applies the refund.
    stripe.state.down = true;
    expect((await stripe.deliver(origin, "evt_refund", "charge.refunded", charge)).status).toBe(
      500,
    );
    expect(await owned()).toBe(true);
    stripe.state.down = false;
    expect((await stripe.deliver(origin, "evt_refund", "charge.refunded", charge)).status).toBe(
      200,
    );
    expect(await owned()).toBe(false);
  },
);

test("a stage without Stripe sells nothing", { timeout: 60000 }, async ({ onTestFinished }) => {
  const worker = await startLocal(crypto.randomUUID(), "accounts@example.com", () => {});
  onTestFinished(() => worker.dispose());
  const { origin } = await worker.ready;
  const { deliver } = fakeStripe();
  expect((await deliver(origin, "evt_any", "checkout.session.completed", {})).status).toBe(404);
});
