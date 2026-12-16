import { AsyncLocalStorage } from "node:async_hooks";

export interface EmailEnv {
  EMAIL: SendEmail;
  EMAIL_FROM: string;
}

// Better Auth catches delivery errors inside runInBackgroundOrAwait.
export const delivery = new AsyncLocalStorage<{ failed: boolean }>();

export async function sendEmail(env: EmailEnv, to: string, subject: string, url: string) {
  const result = delivery.getStore();
  await env.EMAIL.send({ from: env.EMAIL_FROM, to, subject, text: subject + "\n\n" + url }).catch(
    () => {
      if (result) result.failed = true;
    },
  );
}
