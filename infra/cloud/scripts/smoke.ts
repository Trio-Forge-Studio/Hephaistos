import assert from "node:assert/strict";
import { setInterval } from "node:timers/promises";
import { Schema } from "effect";
import { CheckFailed, health, me, post, signInFlow, step, unauthorized } from "../flow.ts";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new CheckFailed({ message: "missing " + name });
  return value;
}

async function staging(origin: string) {
  const api = process.env.RESEND_API_URL || "https://api.resend.com";
  const headers = { authorization: "Bearer " + required("RESEND_API_KEY") };
  const read = async (path: string) => {
    const response = await fetch(new URL(path, api), {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    assert(response.ok);
    return response.json();
  };
  let previous: string | undefined;
  await signInFlow(origin, `delivered+${crypto.randomUUID()}@resend.dev`, async (address) => {
    let attempts = 0;
    for await (const _ of setInterval(1000)) {
      const { data } = await step("list Resend emails", async () =>
        Schema.decodeUnknownSync(
          Schema.Struct({
            object: Schema.Literal("list"),
            data: Schema.Array(
              Schema.Struct({ id: Schema.String, to: Schema.Array(Schema.String) }),
            ),
          }),
        )(await read("/emails?limit=100")),
      );
      const message = data.find(({ to, id }) => to.includes(address) && id !== previous);
      if (message) {
        previous = message.id;
        return step(
          "retrieve Resend email",
          async () =>
            Schema.decodeUnknownSync(
              Schema.Struct({ object: Schema.Literal("email"), text: Schema.String }),
            )(await read("/emails/" + encodeURIComponent(message.id))).text,
        );
      }
      if (++attempts === 15) break;
    }
    throw new CheckFailed({ message: "wait for new Resend email" });
  });
}

async function production(origin: string) {
  const email = required("CANARY_EMAIL");
  const password = required("CANARY_PASSWORD");
  await health(origin);
  const page = (path: string, label: string) =>
    step("GET " + path, async () => {
      const response = await fetch(origin + path, { redirect: "error" });
      assert.equal(response.status, 200);
      assert((await response.text()).includes(label));
    });
  await page("/device", "Approve");
  await page("/reset-password", "New password");
  await unauthorized(origin);
  const session = await step("canary sign-in", async () => {
    const response = await post(origin, "sign-in/email", { email, password });
    assert.equal(response.status, 200);
    const { token } = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.NonEmptyString }))(
      await response.json(),
    );
    const cookie = response.headers
      .getSetCookie()
      .map((entry) => entry.split(";")[0])
      .join("; ");
    assert(cookie);
    return { token, cookie };
  });
  try {
    await step("canary GET /v1/me", async () => {
      assert.equal((await me(origin, session.token)).email, email);
    });
  } finally {
    await step("canary sign-out", async () => {
      const response = await post(origin, "sign-out", {}, session.cookie);
      assert.equal(response.status, 200);
      Schema.decodeUnknownSync(Schema.Struct({ success: Schema.Literal(true) }))(
        await response.json(),
      );
    });
  }
}

try {
  const origin = new URL(required("BASE_URL")).origin;
  switch (process.argv[2]) {
    case "staging":
      await staging(origin);
      break;
    case "production":
      await production(origin);
      break;
    default:
      throw new CheckFailed({ message: "expected staging or production" });
  }
} catch (error) {
  console.error(
    "Smoke check failed at",
    error instanceof CheckFailed ? error.message : "configuration",
  );
  process.exitCode = 1;
}
