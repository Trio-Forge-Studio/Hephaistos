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

// A workers.dev or loopback address needs no custom domain.
export function customDomain(baseUrl: string) {
  const { protocol, hostname } = new URL(baseUrl);
  return protocol === "https:" && !hostname.endsWith(".workers.dev") ? hostname : undefined;
}
