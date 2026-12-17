import type { PurchaseStatus } from "@rofoundry/contracts/cloud";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import Stripe from "stripe";
import { entitlement, stripeEvent } from "./schema.ts";

export interface BillingEnv {
  DB: D1Database;
  SITE_URL: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRICE_ID?: string;
}

type OpenEnv = BillingEnv & Required<Omit<BillingEnv, "DB" | "SITE_URL">>;

const product = "lifetime";
// An inquiry (`warning_*`) takes no money, and a won dispute gives it back.
const revokingDisputes = new Set<string>(["needs_response", "under_review", "lost"]);

// A stage without a Stripe key deploys no catalog, so it sells nothing.
const isOpen = (env: BillingEnv): env is OpenEnv =>
  !!(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.STRIPE_PRICE_ID);

const client = (env: OpenEnv) =>
  new Stripe(env.STRIPE_SECRET_KEY, {
    httpClient: Stripe.createFetchHttpClient(),
    maxNetworkRetries: 2,
  });

const message = (text: string, status: number) => Response.json({ message: text }, { status });

export async function purchaseStatus(env: BillingEnv, userId: string): Promise<PurchaseStatus> {
  const owned = await drizzle(env.DB)
    .select({ id: entitlement.id })
    .from(entitlement)
    .where(and(eq(entitlement.userId, userId), eq(entitlement.status, "active")))
    .limit(1);
  return { open: isOpen(env), owned: owned.length > 0 };
}

export async function startPurchase(env: BillingEnv, user: { id: string; email: string }) {
  if (!isOpen(env)) return message("Purchases are not open yet.", 503);
  if ((await purchaseStatus(env, user.id)).owned) return message("You already own Rofoundry.", 409);

  // The row exists before Stripe is called, and its id is the idempotency key.
  const db = drizzle(env.DB);
  const id = crypto.randomUUID();
  const now = new Date();
  await db
    .insert(entitlement)
    .values({ id, userId: user.id, product, status: "pending", createdAt: now, updatedAt: now });
  const session = await client(env)
    .checkout.sessions.create(
      {
        mode: "payment",
        managed_payments: { enabled: true },
        line_items: [{ price: env.STRIPE_PRICE_ID, quantity: 1 }],
        client_reference_id: user.id,
        customer_email: user.email,
        metadata: { entitlement_id: id },
        payment_intent_data: { metadata: { entitlement_id: id } },
        success_url: `${env.SITE_URL}/account?purchase=complete`,
        cancel_url: `${env.SITE_URL}/account`,
      },
      { idempotencyKey: id },
    )
    .catch(() => undefined);
  if (!session?.url) return message("Could not start the checkout. Please try again.", 502);
  await db
    .update(entitlement)
    .set({ checkoutSessionId: session.id, updatedAt: new Date() })
    .where(eq(entitlement.id, id));
  return Response.json({ url: session.url }, { status: 201 });
}

async function paymentIntentOf(stripe: Stripe, event: Stripe.Event) {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.async_payment_failed": {
      const session = await stripe.checkout.sessions.retrieve(event.data.object.id);
      return typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent?.id;
    }
    case "charge.refunded":
    case "charge.dispute.created":
    case "charge.dispute.closed": {
      const intent = event.data.object.payment_intent;
      return typeof intent === "string" ? intent : intent?.id;
    }
    default:
      return undefined;
  }
}

// Reads the payment as Stripe holds it now, so late, repeated or reordered events agree.
async function sync(stripe: Stripe, paymentIntentId: string) {
  const intent = await stripe.paymentIntents.retrieve(paymentIntentId, {
    expand: ["latest_charge"],
  });
  const id = intent.metadata.entitlement_id;
  if (!id) return undefined;
  const charge = typeof intent.latest_charge === "object" ? intent.latest_charge : null;
  const disputes = await stripe.disputes.list({ payment_intent: paymentIntentId, limit: 100 });
  const revoked = !!charge?.refunded || disputes.data.some((d) => revokingDisputes.has(d.status));
  const status = intent.status !== "succeeded" ? "pending" : revoked ? "revoked" : "active";
  return { id, status, paymentIntentId } as const;
}

export async function stripeWebhook(request: Request, env: BillingEnv) {
  if (!isOpen(env)) return new Response(null, { status: 404 });
  const stripe = client(env);
  const event = await stripe.webhooks
    .constructEventAsync(
      await request.text(),
      request.headers.get("stripe-signature") ?? "",
      env.STRIPE_WEBHOOK_SECRET,
      undefined,
      Stripe.createSubtleCryptoProvider(),
    )
    .catch(() => undefined);
  if (!event) return new Response(null, { status: 400 });

  const db = drizzle(env.DB);
  const seen = await db
    .select({ id: stripeEvent.id })
    .from(stripeEvent)
    .where(eq(stripeEvent.id, event.id))
    .limit(1);
  if (seen.length) return new Response(null);

  let change: Awaited<ReturnType<typeof sync>>;
  try {
    const intent = await paymentIntentOf(stripe, event);
    change = intent ? await sync(stripe, intent) : undefined;
  } catch {
    // Stripe delivers the event again later.
    return new Response(null, { status: 500 });
  }
  const record = db
    .insert(stripeEvent)
    .values({ id: event.id, type: event.type, createdAt: new Date() })
    .onConflictDoNothing();
  if (!change) {
    await record;
    return new Response(null);
  }
  const { id, ...fields } = change;
  await db.batch([
    db
      .update(entitlement)
      .set({ ...fields, updatedAt: new Date() })
      .where(eq(entitlement.id, id)),
    record,
  ]);
  return new Response(null);
}
