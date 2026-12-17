import { Response, type Request } from "miniflare";
import Stripe from "stripe";
import type { LocalStripe } from "./local.ts";
import { stripeWebhookPath } from "./runtime.ts";

const signer = new Stripe("sk_test_signer");

// Answers the Worker's Stripe calls for one buyer's payment, and signs webhook events for it.
export function fakeStripe(checkoutUrl = "https://checkout.stripe.com/c/pay/cs_local") {
  const webhookSecret = "whsec_local";
  const state = {
    calls: [] as string[],
    created: [] as { params: URLSearchParams; idempotencyKey: string | null }[],
    session: { id: "cs_local", url: checkoutUrl },
    intent: { id: "pi_local", status: "processing", metadata: {} as Record<string, string> },
    paymentIntent: null as string | null,
    refunded: false,
    disputes: [] as { id: string; status: string }[],
    down: false,
  };
  const json = (body: object) => Response.json({ ...body });
  const api = async (request: Request) => {
    const url = new URL(request.url);
    state.calls.push(`${request.method} ${url.pathname}`);
    if (state.down) return Response.json({ error: { message: "down" } }, { status: 500 });
    if (request.method === "POST" && url.pathname === "/v1/checkout/sessions") {
      const params = new URLSearchParams(await request.text());
      state.created.push({ params, idempotencyKey: request.headers.get("idempotency-key") });
      return json({ object: "checkout.session", ...state.session, payment_intent: null });
    }
    if (url.pathname === `/v1/checkout/sessions/${state.session.id}`) {
      return json({
        object: "checkout.session",
        ...state.session,
        payment_intent: state.paymentIntent,
      });
    }
    if (url.pathname === `/v1/payment_intents/${state.intent.id}`) {
      const charge = { id: "ch_local", object: "charge", refunded: state.refunded };
      return json({ object: "payment_intent", ...state.intent, latest_charge: charge });
    }
    if (
      url.pathname === "/v1/disputes" &&
      url.searchParams.get("payment_intent") === state.intent.id
    ) {
      const data = state.disputes.map((d) => ({ object: "dispute", ...d }));
      return json({ object: "list", data, has_more: false, url: "/v1/disputes" });
    }
    return Response.json({ error: { message: "unexpected call" } }, { status: 404 });
  };

  // The buyer pays the Checkout that the Worker started last.
  const pay = () => {
    const entitlementId = state.created.at(-1)?.params.get("metadata[entitlement_id]") ?? "";
    state.paymentIntent = state.intent.id;
    Object.assign(state.intent, {
      status: "succeeded",
      metadata: { entitlement_id: entitlementId },
    });
    return entitlementId;
  };

  const deliver = async (
    origin: string,
    id: string,
    type: string,
    object: object,
    secret = webhookSecret,
  ) => {
    const payload = JSON.stringify({ id, object: "event", type, data: { object } });
    const signature = await signer.webhooks.generateTestHeaderStringAsync({ payload, secret });
    return fetch(origin + stripeWebhookPath, {
      method: "POST",
      headers: { "stripe-signature": signature, "content-type": "application/json" },
      body: payload,
    });
  };

  const local: LocalStripe = { api, webhookSecret, priceId: "price_local" };
  return { state, local, pay, deliver };
}
