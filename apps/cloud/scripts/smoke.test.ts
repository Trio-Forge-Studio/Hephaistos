import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { emailLink, post, testCaptcha } from "../flow.ts";
import { localSite, startLocal } from "../local.ts";

const smoke = (env: NodeJS.ProcessEnv) =>
  promisify(execFile)(process.execPath, ["scripts/smoke.ts"], {
    env: { ...process.env, ...env },
    timeout: 90000,
  });

test("the smoke check signs in, pairs a device and checks Turnstile without sending mail", async ({
  onTestFinished,
}) => {
  const messages: { to: string; text: string }[] = [];
  const worker = await startLocal(crypto.randomUUID(), "accounts@example.com", (mail) => {
    messages.push(mail);
  });
  onTestFinished(() => worker.dispose());
  const { origin } = await worker.ready;
  const email = "smoke@example.com";
  const password = crypto.randomUUID();
  expect(
    (await post(origin, "sign-up/email", { email, password, name: "Smoke" }, testCaptcha)).status,
  ).toBe(200);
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
  expect(messages).toHaveLength(1);

  await expect(smoke({ ...env, SMOKE_PASSWORD: crypto.randomUUID() })).rejects.toMatchObject({
    code: 1,
    stderr: "Smoke check failed at account sign-in\n",
    stdout: "",
  });
}, 180000);
