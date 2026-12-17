import { cloudOrigin } from "@/auth";

// Mirrors /v1/purchase in packages/contracts/src/cloud.ts.
export interface PurchaseStatus {
  open: boolean;
  owned: boolean;
}

const purchaseURL = cloudOrigin + "/v1/purchase";

export async function purchaseStatus(): Promise<PurchaseStatus> {
  const response = await fetch(purchaseURL, { credentials: "include" });
  if (!response.ok) throw new Error(`Purchase status failed with ${response.status}`);
  return response.json();
}

// Resolves to the Stripe Checkout address, or to a message for the buyer.
export async function startPurchase(): Promise<{ url: string } | { message: string }> {
  const response = await fetch(purchaseURL, { method: "POST", credentials: "include" });
  const body = await response.json().catch(() => ({}));
  if (response.status === 201 && typeof body.url === "string") return { url: body.url };
  return { message: body.message ?? "Could not start the checkout. Please try again." };
}
