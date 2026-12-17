import { deviceAuthorizationClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

export const cloudOrigin = import.meta.env.VITE_CLOUD_ORIGIN || "https://api.rofoundry.com";

export const auth = createAuthClient({
  baseURL: cloudOrigin,
  fetchOptions: { credentials: "include" },
  plugins: [deviceAuthorizationClient()],
});

const messages: Record<string, string> = {
  MISSING_RESPONSE: "Complete the security check and try again.",
  VERIFICATION_FAILED: "The security check failed. Please try again.",
  UNKNOWN_ERROR: "Could not verify the security check. Please try again.",
  INVALID_EMAIL: "Enter a valid email address.",
  INVALID_EMAIL_OR_PASSWORD: "Check your email and password and try again.",
  EMAIL_NOT_VERIFIED: "Verify your email before signing in.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL:
    "An account with this email already exists. Try signing in.",
  PASSWORD_TOO_SHORT: "Use at least 8 characters for your password.",
  PASSWORD_TOO_LONG: "Use at most 128 characters for your password.",
  INVALID_PASSWORD: "Your current password is incorrect.",
  INVALID_TOKEN: "This link is invalid or has expired.",
};

export function errorMessage(error: { code?: string | undefined; message?: string | undefined }) {
  return messages[error.code ?? ""] ?? error.message ?? "Something went wrong. Please try again.";
}

export const connectionError = "Could not reach Rofoundry. Check your connection and try again.";

export function nextPath() {
  const next = new URLSearchParams(location.search).get("next");
  if (!next?.startsWith("/") || next.startsWith("//")) return null;
  const url = URL.parse(next, location.origin);
  return url?.origin === location.origin ? next : null;
}

export function authLink(path: string) {
  const next = nextPath();
  return next ? path + "?next=" + encodeURIComponent(next) : path;
}

export function verificationURL() {
  const url = new URL(authLink("/sign-in"), location.origin);
  url.searchParams.set("verified", "1");
  return url.href;
}
