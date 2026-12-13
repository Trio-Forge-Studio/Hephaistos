export const minimumRobux = 30_000;

export const rates = [
  { label: "Standard", tenThousandthsUsd: 38 },
  { label: "Eligible purchases by verified U.S. players aged 18+", tenThousandthsUsd: 54 },
  { label: "Earned before Sep 5, 2025 at 10 AM PT", tenThousandthsUsd: 35 },
] as const;

export function parseRobux(input: string) {
  const value = input.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value)) return undefined;
  const amount = Number(value.replaceAll(",", ""));
  return Number.isSafeInteger(amount) ? amount : undefined;
}

export function estimateUsd(amount: number, rate: (typeof rates)[number]) {
  const cents = (BigInt(amount) * BigInt(rate.tenThousandthsUsd) + 50n) / 100n;
  return `$${(cents / 100n).toLocaleString("en-US")}.${String(cents % 100n).padStart(2, "0")}`;
}
