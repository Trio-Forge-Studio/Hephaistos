import { AsyncLocalStorage } from "node:async_hooks";

export interface EmailEnv {
  EMAIL_PROVIDER: string;
  EMAIL_FROM: string;
  EMAIL?: SendEmail;
  RESEND_API_KEY?: string;
}

interface Mail {
  from: string;
  to: string;
  subject: string;
  text: string;
}

// A provider rejects when the message was not accepted.
const providers: Record<string, (env: EmailEnv, mail: Mail) => Promise<unknown>> = {
  cloudflare: async (env, mail) => {
    if (!env.EMAIL) throw new Error("Missing EMAIL binding");
    return env.EMAIL.send(mail);
  },
  resend: async (env, mail) => {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(mail),
    });
    if (!response.ok) throw new Error("Resend refused the message");
  },
};

// Better Auth catches delivery errors inside runInBackgroundOrAwait.
export const delivery = new AsyncLocalStorage<{ failed: boolean }>();

export async function sendEmail(env: EmailEnv, to: string, subject: string, url: string) {
  const result = delivery.getStore();
  const mail = { from: env.EMAIL_FROM, to, subject, text: subject + "\n\n" + url };
  await Promise.resolve()
    .then(() => providers[env.EMAIL_PROVIDER]!(env, mail))
    .catch(() => {
      if (result) result.failed = true;
    });
}
