import * as Schema from "effect/Schema";
import { Rpc } from "effect/rpc";

export const AccountUser = Schema.Struct({ email: Schema.String, name: Schema.String });
export type AccountUser = typeof AccountUser.Type;

/** `unavailable` means the build names no cloud origin, so it cannot sign in. */
export const AccountStatus = Schema.Union([
  Schema.Struct({ state: Schema.Literal("unavailable") }),
  Schema.Struct({ state: Schema.Literal("signedOut") }),
  Schema.Struct({ state: Schema.Literal("signedIn"), user: AccountUser }),
]);
export type AccountStatus = typeof AccountStatus.Type;

export const AccountSignInStep = Schema.Union([
  Schema.Struct({
    step: Schema.Literal("code"),
    userCode: Schema.String,
    url: Schema.String,
    opened: Schema.Boolean,
  }),
  Schema.Struct({ step: Schema.Literal("signedIn"), user: AccountUser }),
]);
export type AccountSignInStep = typeof AccountSignInStep.Type;

export const AccountFailure = Schema.Literals([
  "unavailable",
  "offline",
  "denied",
  "expired",
  "storage",
  "failed",
]);
export type AccountFailure = typeof AccountFailure.Type;

export class AccountError extends Schema.TaggedError<AccountError>()("AccountError", {
  reason: AccountFailure,
}) {}

export const accountCalls = [
  Rpc.make("accountStatus", { success: AccountStatus, error: AccountError }),
  Rpc.make("accountSignIn", { stream: true, success: AccountSignInStep, error: AccountError }),
  Rpc.make("accountSignOut", { error: AccountError }),
] as const;
