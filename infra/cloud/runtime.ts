export const main = "./src/worker.ts";
export const compatibility = { date: "2026-11-24" };
export const migrations = "./drizzle";
export const telemetryRateLimit = {
  namespaceId: "1001",
  simple: { limit: 120, period: 60 },
} as const;
