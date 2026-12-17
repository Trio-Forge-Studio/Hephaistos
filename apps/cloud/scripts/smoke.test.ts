import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { emailLink, post } from "../flow.ts";
import { localSite, startLocal } from "../local.ts";

const smoke = (env: NodeJS.ProcessEnv) =>
  promisify(execFile)(process.execPath, ["scripts/smoke.ts"], {
    env: { ...process.env, ...env },
    timeout: 90000,
  });

test("the smoke check signs the smoke account in, pairs a device and sends one email", async ({
  onTestFinished,
}) => {
  const messages: { to: string; text: string }[] = [];
  let fail = false;
  const worker = await startLocal(crypto.randomUUID(), "accounts@example.com", (mail) => {
    if (fail) throw new Error("refused");
    messages.push(mail);
  });
  onTestFinished(() => worker.dispose());
  const { origin } = await worker.ready;
  const email = "smoke@example.com";
  const password = crypto.randomUUID();
  expect((await post(origin, "sign-up/email", { email, password, name: "Smoke" })).status).toBe(
    200,
  );
  const verified = await fetch(emailLink(origin, messages[0]?.text ?? ""), { redirect: "manual" });
  expect(verified.headers.get("location")).toBe(localSite + "/sign-in?verified=1");
  const env = {
    BASE_URL: origin,
    SITE_URL: localSite,
    SMOKE_EMAIL: email,
    SMOKE_PASSWORD: password,
  };
  await smoke(env);
  const db = await worker.getD1Database("DB");
  const sessions = () => db.prepare("SELECT count(*) FROM session").first("count(*)");
  expect(await sessions()).toBe(0);
  expect(messages).toHaveLength(2);
  expect(messages[1]).toMatchObject({ to: email, text: expect.stringContaining("Reset") });
  expect(emailLink(origin, messages[1]?.text ?? "").searchParams.get("callbackURL")).toBe(
    localSite + "/reset-password",
  );

  await expect(smoke({ ...env, SMOKE_PASSWORD: crypto.randomUUID() })).rejects.toMatchObject({
    code: 1,
    stderr: "Smoke check failed at account sign-in\n",
    stdout: "",
  });
  fail = true;
  await expect(smoke(env)).rejects.toMatchObject({
    code: 1,
    stderr: "Smoke check failed at account password reset email\n",
  });
  expect(await sessions()).toBe(0);
  expect(messages).toHaveLength(2);
}, 180000);
