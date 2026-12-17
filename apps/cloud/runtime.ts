export const main = "./src/worker.ts";
export const compatibility = { date: "2026-11-24" };
export const migrations = "./drizzle";
export const testTurnstile = {
  sitekey: "1x00000000000000000000AA",
  secret: "1x0000000000000000000000000000000AA",
};
export const telemetryRateLimit = {
  namespaceId: "1001",
  simple: { limit: 30, period: 60 },
} as const;

export const stripeWebhookPath = "/v1/stripe/webhook";
// Each of them changes whether a payment grants the license.
export const stripeEvents = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "charge.refunded",
  "charge.dispute.created",
  "charge.dispute.closed",
];

// A workers.dev or loopback address needs no custom domain.
export function customDomain(baseUrl: string) {
  const { protocol, hostname } = new URL(baseUrl);
  return protocol === "https:" && !hostname.endsWith(".workers.dev") ? hostname : undefined;
}
