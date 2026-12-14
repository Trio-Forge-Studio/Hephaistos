import { AsyncLocalStorage } from "node:async_hooks";

export interface EmailEnv {
  RESEND_API_KEY: string;
  EMAIL_FROM: string;
  EMAIL_AUDIENCE?: string;
}

const testAddress = /^(?:delivered|bounced|complained)(?:\+[a-z0-9._+-]+)?@resend\.dev$/i;

// Better Auth catches delivery errors inside runInBackgroundOrAwait.
export const delivery = new AsyncLocalStorage<{ failed: boolean }>();

export async function sendEmail(env: EmailEnv, to: string, subject: string, url: string) {
  const result = delivery.getStore();
  if (env.EMAIL_AUDIENCE !== "anyone" && !testAddress.test(to)) {
    if (result) result.failed = true;
    return;
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from: env.EMAIL_FROM, to, subject, text: subject + "\n\n" + url }),
  }).catch(() => null);
  if (!response?.ok && result) result.failed = true;
}
