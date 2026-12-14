import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { Schema } from "effect";
import { Response } from "miniflare";
import { expect, test, vi } from "vitest";
import { emailLink, post } from "../flow.ts";
import { startLocal } from "../local.ts";

const from = "accounts@example.com";
const decode = Schema.decodeUnknownSync(
  Schema.Struct({
    from: Schema.String,
    to: Schema.String,
    subject: Schema.String,
    text: Schema.String,
  }),
);
const smoke = (mode: string, env: NodeJS.ProcessEnv) =>
  promisify(execFile)(process.execPath, ["scripts/smoke.ts", mode], {
    env: { ...process.env, ...env },
    timeout: 90000,
  });

test("staging reads verification and reset mail from Resend", async ({ onTestFinished }) => {
  vi.stubEnv("EMAIL_AUDIENCE", "test");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const key = crypto.randomUUID();
  const messages: {
    id: string;
    created_at: string;
    message_id: string;
    to: string[];
    from: string;
    subject: string;
    text: string;
    last_event: string;
    scheduled_at: null;
  }[] = [];
  const worker = await startLocal(crypto.randomUUID(), key, from, async (request) => {
    const { to, subject, text } = decode(await request.json());
    const id = crypto.randomUUID();
    messages.unshift({
      id,
      message_id: `<${id}@example.com>`,
      to: [to],
      from,
      subject,
      text,
      created_at: new Date().toISOString().replace("T", " ").replace("Z", "+00"),
      last_event: "delivered",
      scheduled_at: null,
    });
    return Response.json({ id });
  });
  onTestFinished(() => worker.dispose());
  const { origin } = await worker.ready;
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.method !== "GET" || request.headers.authorization !== "Bearer " + key) {
      response.writeHead(403).end();
      return;
    }
    const path = new URL(request.url ?? "/", origin).pathname;
    if (path === "/emails") {
      const data = messages.map(({ text: _text, ...fields }) => ({
        ...fields,
        cc: null,
        bcc: null,
        reply_to: null,
      }));
      response.end(JSON.stringify({ object: "list", has_more: false, data }));
      return;
    }
    const message = messages.find(({ id }) => path === "/emails/" + id);
    if (!message) {
      response.writeHead(404).end();
      return;
    }
    response.end(
      JSON.stringify({
        object: "email",
        ...message,
        html: null,
        cc: [],
        bcc: [],
        reply_to: [],
        tags: [],
      }),
    );
  }).listen(0, "127.0.0.1");
  onTestFinished(() => server[Symbol.asyncDispose]());
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing Resend port");
  const env = {
    BASE_URL: origin,
    RESEND_API_KEY: key,
    RESEND_API_URL: "http://127.0.0.1:" + address.port,
  };
  await smoke("staging", env);
  expect(messages).toHaveLength(2);
  expect(messages[0]?.to[0]).toMatch(/^delivered\+[^@]+@resend\.dev$/);
  expect(messages[1]?.to).toEqual(messages[0]?.to);
}, 120000);

test("production signs the canary out and reports a bad password without sending mail", async ({
  onTestFinished,
}) => {
  const messages: string[] = [];
  const worker = await startLocal(
    crypto.randomUUID(),
    crypto.randomUUID(),
    from,
    async (request) => {
      messages.push(decode(await request.json()).text);
      return Response.json({ id: crypto.randomUUID() });
    },
  );
  onTestFinished(() => worker.dispose());
  const { origin } = await worker.ready;
  const email = "canary@example.com";
  const password = crypto.randomUUID();
  expect((await post(origin, "sign-up/email", { email, password, name: "Canary" })).status).toBe(
    200,
  );
  expect((await fetch(emailLink(origin, messages[0] ?? ""))).status).toBe(200);
  const env = { BASE_URL: origin, CANARY_EMAIL: email, CANARY_PASSWORD: password };
  await smoke("production", env);
  const db = await worker.getD1Database("DB");
  expect(await db.prepare("SELECT count(*) FROM session").first("count(*)")).toBe(0);
  await expect(
    smoke("production", { ...env, CANARY_PASSWORD: crypto.randomUUID() }),
  ).rejects.toMatchObject({
    code: 1,
    stderr: "Smoke check failed at canary sign-in\n",
    stdout: "",
  });
  expect(messages).toHaveLength(1);
}, 120000);
