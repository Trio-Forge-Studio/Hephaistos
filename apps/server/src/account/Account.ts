import { randomUUID } from "node:crypto";
import process from "node:process";
import {
  AccountError,
  type AccountFailure,
  type AccountSignInStep,
  type AccountStatus,
  AccountUser,
} from "@rofoundry/contracts";
import { CloudSessionReply, type CloudSessionRequest } from "@rofoundry/contracts/ipc";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { host, inLinuxEngine } from "../wsl/Channel.ts";
import { openUrl } from "./Browser.ts";

export const clientId = "rofoundry-desktop";
const fail = (reason: AccountFailure) => new AccountError({ reason });

export interface SessionStore {
  readonly read: Effect.Effect<string | null, AccountError>;
  readonly write: (token: string) => Effect.Effect<void, AccountError>;
  readonly remove: Effect.Effect<void, AccountError>;
}

const isReply = Schema.is(CloudSessionReply);
/** The desktop keeps the token encrypted. The server holds it only for the call that needs it. */
export function desktopStore(origin: string): SessionStore {
  const call = (action: CloudSessionRequest["action"], token?: string) =>
    Effect.callback<string | null, AccountError>((resume) => {
      const unavailable = () => resume(Effect.fail(fail("storage")));
      if (!process.connected || !process.send) return unavailable();
      const request: CloudSessionRequest = {
        type: "cloud-session",
        nonce: randomUUID(),
        origin,
        action,
        ...(token === undefined ? {} : { token }),
      };
      const receive = (message: unknown) => {
        if (!isReply(message) || message.nonce !== request.nonce) return;
        resume(
          message.result.ok ? Effect.succeed(message.result.token) : Effect.fail(fail("storage")),
        );
      };
      const timeout = setTimeout(unavailable, 10_000);
      process.on("message", receive);
      process.once("disconnect", unavailable);
      process.send(request, (error) => {
        if (error) unavailable();
      });
      return Effect.sync(() => {
        clearTimeout(timeout);
        process.off("message", receive);
        process.off("disconnect", unavailable);
      });
    });
  return {
    read: call("read"),
    write: (token) => Effect.asVoid(call("write", token)),
    remove: Effect.asVoid(call("remove")),
  };
}

const browse = (url: string) =>
  Effect.promise(() =>
    (inLinuxEngine ? host(Schema.Boolean, "browse", [url]) : openUrl(url)).catch(() => false),
  );

const DeviceCode = Schema.Struct({
  device_code: Schema.String,
  user_code: Schema.String,
  verification_uri_complete: Schema.String,
  interval: Schema.Finite,
  expires_in: Schema.Finite,
});
const AccessToken = Schema.Struct({ access_token: Schema.String.check(Schema.isMinLength(1)) });
const TokenError = Schema.Struct({ error: Schema.String });

export function make({
  origin,
  store = origin ? desktopStore(origin) : undefined,
  request = fetch,
  open = browse,
}: {
  origin: string | null;
  store?: SessionStore | undefined;
  request?: typeof fetch;
  open?: (url: string) => Effect.Effect<boolean>;
}) {
  const send = (path: string, init: RequestInit = {}) =>
    Effect.tryPromise({
      try: (signal) =>
        request(origin + path, {
          ...init,
          redirect: "error",
          signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        }),
      catch: () => fail("offline"),
    });
  const body = (response: Response) =>
    Effect.tryPromise({
      try: (): Promise<unknown> => response.json(),
      catch: () => fail("failed"),
    });
  const read = <S extends Schema.Decoder<unknown>>(schema: S, value: unknown) =>
    Schema.decodeUnknownEffect(schema)(value).pipe(Effect.mapError(() => fail("failed")));
  const auth = (path: string, payload: object, headers: Record<string, string> = {}) =>
    send("/api/auth/" + path, {
      method: "POST",
      headers: { origin: origin ?? "", ...headers, "content-type": "application/json" },
      body: JSON.stringify(payload),
    });

  /** The signed-in user, or null when the Worker no longer accepts the token. */
  const me = Effect.fnUntraced(function* (token: string) {
    const response = yield* send("/v1/me", { headers: { authorization: "Bearer " + token } });
    if (response.status === 401) return null;
    if (!response.ok) return yield* fail("failed");
    const { email, name } = yield* read(AccountUser, yield* body(response));
    return { email, name };
  });

  const poll = Effect.fnUntraced(function* (
    session: SessionStore,
    code: typeof DeviceCode.Type,
  ): Effect.fn.Return<AccountSignInStep, AccountError> {
    let interval = Math.max(code.interval, 1);
    const deadline = Date.now() + code.expires_in * 1000;
    while (true) {
      yield* Effect.sleep(Duration.seconds(interval));
      if (Date.now() > deadline) return yield* fail("expired");
      const response = yield* auth("device/token", {
        client_id: clientId,
        device_code: code.device_code,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      }).pipe(Effect.option);
      // A dropped connection is retried until the code expires.
      if (Option.isNone(response)) continue;
      const value = yield* body(response.value);
      if (response.value.ok) {
        const { access_token } = yield* read(AccessToken, value);
        yield* session.write(access_token);
        const user = yield* me(access_token);
        if (!user) return yield* fail("failed");
        return { step: "signedIn", user };
      }
      const { error } = yield* read(TokenError, value);
      if (error === "authorization_pending") continue;
      if (error === "slow_down") interval += 5;
      else if (error === "access_denied") return yield* fail("denied");
      else if (error === "expired_token") return yield* fail("expired");
      else return yield* fail("failed");
    }
  });

  return {
    status: Effect.gen(function* (): Effect.fn.Return<AccountStatus, AccountError> {
      if (!origin || !store) return { state: "unavailable" };
      const token = yield* store.read;
      if (!token) return { state: "signedOut" };
      const user = yield* me(token);
      if (user) return { state: "signedIn", user };
      yield* store.remove;
      return { state: "signedOut" };
    }),
    signIn: (): Stream.Stream<AccountSignInStep, AccountError> => {
      if (!origin || !store) return Stream.fail(fail("unavailable"));
      return Stream.unwrap(
        Effect.gen(function* () {
          const issued = yield* auth("device/code", { client_id: clientId });
          if (!issued.ok) return yield* fail("failed");
          const code = yield* read(DeviceCode, yield* body(issued));
          const opened = yield* open(code.verification_uri_complete);
          const shown: AccountSignInStep = {
            step: "code",
            userCode: code.user_code,
            url: code.verification_uri_complete,
            opened,
          };
          return Stream.make(shown).pipe(Stream.concat(Stream.fromEffect(poll(store, code))));
        }),
      );
    },
    signOut: Effect.gen(function* () {
      if (!origin || !store) return;
      const token = yield* store.read;
      if (!token) return;
      // Revoking is best effort: the desktop forgets the token even when the Worker is offline.
      yield* auth("sign-out", {}, { authorization: "Bearer " + token }).pipe(Effect.ignore);
      yield* store.remove;
    }),
  };
}
