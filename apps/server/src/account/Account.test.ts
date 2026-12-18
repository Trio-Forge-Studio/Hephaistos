import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { clientId, make, type SessionStore } from "./Account.ts";

const origin = "https://api.example.test";
const user = { id: "u1", email: "ada@example.test", name: "Ada" };

function memory(initial: string | null = null) {
  const state = { token: initial };
  const store: SessionStore = {
    read: Effect.sync(() => state.token),
    write: (token) => Effect.sync(() => void (state.token = token)),
    remove: Effect.sync(() => void (state.token = null)),
  };
  return { state, store };
}

function worker(tokenReplies: Response[] = []) {
  const calls: { path: string; body: unknown; headers: Headers }[] = [];
  const request: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ path: url.pathname, body, headers });
    if (url.pathname === "/v1/me")
      return headers.get("authorization") === "Bearer good"
        ? Response.json(user)
        : Response.json({ _tag: "Unauthorized" }, { status: 401 });
    if (url.pathname === "/api/auth/device/code")
      return Response.json({
        device_code: "device",
        user_code: "ABCD1234",
        verification_uri_complete: "https://example.test/device?user_code=ABCD1234",
        interval: 5,
        expires_in: 600,
      });
    if (url.pathname === "/api/auth/device/token")
      return tokenReplies.shift() ?? Response.json({ error: "server_error" }, { status: 500 });
    if (url.pathname === "/api/auth/sign-out") return Response.json({ success: true });
    return new Response(null, { status: 404 });
  };
  return { calls, request };
}

const pending = () => Response.json({ error: "authorization_pending" }, { status: 400 });
const open = () => Effect.succeed(true);

it.effect("is unavailable without a cloud origin", () =>
  Effect.gen(function* () {
    const account = make({ origin: null });
    expect(yield* account.status).toEqual({ state: "unavailable" });
    const error = yield* Effect.flip(Stream.runCollect(account.signIn()));
    expect(error.reason).toBe("unavailable");
  }),
);

it.effect("reads the user for a saved token and forgets a rejected one", () =>
  Effect.gen(function* () {
    const { request } = worker();
    const good = memory("good");
    expect(yield* make({ origin, store: good.store, request }).status).toEqual({
      state: "signedIn",
      user: { email: user.email, name: user.name },
    });
    const revoked = memory("revoked");
    expect(yield* make({ origin, store: revoked.store, request }).status).toEqual({
      state: "signedOut",
    });
    expect(revoked.state.token).toBeNull();
  }),
);

it.effect("shows the code, polls at the server's pace and saves the approved token", () =>
  Effect.gen(function* () {
    const { calls, request } = worker([
      pending(),
      Response.json({ error: "slow_down" }, { status: 400 }),
      Response.json({ access_token: "good", token_type: "Bearer" }),
    ]);
    const { state, store } = memory();
    const opened: string[] = [];
    const account = make({
      origin,
      store,
      request,
      open: (url) => Effect.sync(() => opened.push(url) > 0),
    });
    const fiber = yield* Effect.forkChild(Stream.runCollect(account.signIn()));
    yield* TestClock.adjust("5 seconds");
    yield* TestClock.adjust("5 seconds");
    // slow_down adds five seconds to the interval.
    yield* TestClock.adjust("5 seconds");
    expect(calls.filter((call) => call.path === "/api/auth/device/token")).toHaveLength(2);
    yield* TestClock.adjust("5 seconds");
    const steps = yield* Fiber.join(fiber);
    expect(steps).toEqual([
      {
        step: "code",
        userCode: "ABCD1234",
        url: "https://example.test/device?user_code=ABCD1234",
        opened: true,
      },
      { step: "signedIn", user: { email: user.email, name: user.name } },
    ]);
    expect(opened).toEqual(["https://example.test/device?user_code=ABCD1234"]);
    expect(state.token).toBe("good");
    expect(calls[0]?.body).toEqual({ client_id: clientId });
    expect(calls[1]?.body).toEqual({
      client_id: clientId,
      device_code: "device",
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    });
  }),
);

it.effect("ends with the reason the browser gave", () =>
  Effect.gen(function* () {
    for (const [error, reason] of [
      ["access_denied", "denied"],
      ["expired_token", "expired"],
    ] as const) {
      const { request } = worker([Response.json({ error }, { status: 400 })]);
      const { state, store } = memory();
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(make({ origin, store, request, open }).signIn()),
      );
      yield* TestClock.adjust("5 seconds");
      const failure = yield* Effect.flip(Fiber.join(fiber));
      expect(failure.reason).toBe(reason);
      expect(state.token).toBeNull();
    }
  }),
);

it.effect("revokes the session and forgets the token on sign-out", () =>
  Effect.gen(function* () {
    const { calls, request } = worker();
    const { state, store } = memory("good");
    yield* make({ origin, store, request, open }).signOut;
    expect(state.token).toBeNull();
    const signOut = calls.find((call) => call.path === "/api/auth/sign-out");
    expect(signOut?.headers.get("authorization")).toBe("Bearer good");
    expect(signOut?.headers.get("origin")).toBe(origin);
  }),
);

it.effect("forgets the token even when the Worker is unreachable", () =>
  Effect.gen(function* () {
    const { state, store } = memory("good");
    const request: typeof fetch = () => Promise.reject(new TypeError("fetch failed"));
    yield* make({ origin, store, request, open }).signOut;
    expect(state.token).toBeNull();
  }),
);
