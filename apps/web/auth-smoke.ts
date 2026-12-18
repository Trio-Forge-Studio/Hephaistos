import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright-core";
import { preview } from "vite-plus";
import { fakeStripe } from "../cloud/fake-stripe.ts";
import { approvedToken, emailLink, issueCode, me } from "../cloud/flow.ts";
import { localPort, startLocal } from "../cloud/local.ts";

const port = await localPort();
const site = "http://127.0.0.1:" + port;
const email = "player@example.com";
const messages: string[] = [];
// Checkout returns the buyer at once, as if they had paid on Stripe's page.
const stripe = fakeStripe(site + "/account?purchase=complete");

await using cleanup = new AsyncDisposableStack();
const worker = await startLocal(
  crypto.randomUUID(),
  "accounts@example.com",
  (mail) => {
    assert.equal(mail.to, email);
    messages.push(mail.text);
  },
  "cloudflare",
  {},
  site,
  stripe.local,
);
cleanup.defer(() => worker.dispose());

const { origin } = await worker.ready;
const outDir = ".headless/auth";
await promisify(execFile)("vp", ["build"], {
  env: { ...process.env, ROFOUNDRY_AUTH_SMOKE: "1", VITE_CLOUD_ORIGIN: origin },
});
const server = await preview({
  configFile: false,
  appType: "mpa",
  build: { outDir: outDir + "/client" },
  preview: { host: "127.0.0.1", port, strictPort: true },
  logLevel: "error",
});
cleanup.defer(() => server.close());
const paths = ["sign-up", "sign-in", "forgot-password", "reset-password", "account", "device"];
await Promise.all(
  paths.map(async (path) => {
    const response = await fetch(site + "/" + path, {
      redirect: "error",
      headers: { accept: "text/html" },
    });
    assert.equal(response.status, 200, path);
    assert.match(await response.text(), /Rofoundry account/);
  }),
);
console.log("Direct loads returned 200 for", paths.join(", "));
await using browser = await chromium.launch();
await using page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(10000);
const errors: string[] = [];
const config = origin + "/v1/config";
const signInEndpoint = origin + "/api/auth/sign-in/email";
let checks = 0;
page.on("request", (request) => {
  if (request.url() === config) checks++;
});
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => {
  // Signing in before verification deliberately returns 403.
  if (message.location().url === signInEndpoint && message.text().includes("403")) return;
  if (message.type() === "error") errors.push(message.text());
});
const input = (name: string) => page.getByLabel(name, { exact: true });
const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
const link = (name: string) => page.getByRole("link", { name, exact: true }).click();
const visible = (text: string) => page.getByText(text, { exact: true }).waitFor();
const hasChallenge = () =>
  page.frames().some((frame) => frame.url().startsWith("https://challenges.cloudflare.com/"));
async function shot(name: string, layout: "mobile" | "desktop" = "mobile") {
  const desktop = layout === "desktop";
  if (name === "sign-up" || name === "forgot-password") {
    await page.locator('button[type="submit"]:enabled').waitFor();
    assert(hasChallenge());
  }
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
  if (desktop)
    await page.locator("picture img").evaluate((image: HTMLImageElement) => image.decode());
  const path = resolve("../../.headless/auth", name + (desktop ? "-desktop.png" : ".png"));
  await page.screenshot({ path, fullPage: true, animations: "disabled" });
  console.log(path);
}
async function checkPasswordVisibility() {
  const password = input("Password");
  await input("Email").focus();
  await page.keyboard.press("Tab");
  assert(await password.evaluate((node) => node === document.activeElement));
  assert.equal(await password.getAttribute("type"), "password");
  await password.fill("example only");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  assert.equal(await password.getAttribute("type"), "text");
  await click("Hide password");
  assert.equal(await password.getAttribute("type"), "password");
  assert.equal(await password.inputValue(), "example only");
  await password.clear();
}
async function signIn(password: string) {
  await input("Email").fill(email);
  await input("Password").fill(password);
  await click("Sign in");
}
async function resend() {
  const before = checks;
  const request = page.waitForRequest(origin + "/api/auth/send-verification-email");
  await click("Resend verification email");
  assert(await (await request).headerValue("x-captcha-response"));
  await visible("Check your email for a new link.");
  assert.equal(checks, before + 1);
  assert(!hasChallenge());
}
async function signOut() {
  await click("Sign out");
  await page.waitForURL(site + "/");
  await link("Sign in");
}
const password = crypto.randomUUID();
await page.goto(site + "/account");

await page.waitForURL(
  (url) => url.pathname === "/sign-in" && url.searchParams.get("next") === "/account",
);
await input("Email").waitFor();
await shot("sign-in", "desktop");
await checkPasswordVisibility();
await link("Create an account");
await shot("sign-up", "desktop");
await page.setViewportSize({ width: 360, height: 800 });
await checkPasswordVisibility();
await input("Name").fill("Player");
await input("Email").fill(email);
await shot("sign-up");
await input("Password").fill(password);
await click("Create account");
await visible("Check your email");
assert.equal(messages.length, 1);
await shot("check-email");
assert.equal(checks, 1, "Only sign-up should have requested a challenge");
assert(!hasChallenge());
await resend();
assert.equal(messages.length, 2);

await link("Sign in");
const unverified = page.waitForResponse(signInEndpoint);
await signIn(password);
assert.equal((await unverified).status(), 403);
await visible("Verify your email before signing in.");
await shot("unverified");
assert.equal(checks, 2, "Offering to resend on sign-in must not start a challenge");
assert.equal(await page.locator('script[src^="https://challenges.cloudflare.com/"]').count(), 0);

// A failed check must leave the resend available without sending any mail.
const failedCheck = Promise.withResolvers<void>();
await page.route(
  config,
  async (route) => {
    await failedCheck.promise;
    await route.fulfill({ json: {} });
  },
  { times: 1 },
);
const resendButton = page.getByRole("button", { name: /Resend verification email/ });
const position = await resendButton.boundingBox();
await resendButton.click();
const disabled = await resendButton.isDisabled();
const checkingPosition = await resendButton.boundingBox();
failedCheck.resolve();
assert(disabled);
assert.deepEqual(checkingPosition, position);
await page.getByText(/^Could not load the security check/).waitFor();
assert.equal(messages.length, 2);
await resend();
assert.equal(messages.length, 3);
messages.splice(0, 2);
await page.goto(emailLink(origin, messages.shift() ?? "").href);
await visible("Email verified");
assert.equal(new URL(page.url()).searchParams.get("next"), "/account");
await shot("sign-in");
await signIn(password);
await visible(email);
assert.equal(await input("Name").inputValue(), "Player");
assert(await input("Sign out other devices").isChecked());
await page.getByRole("button", { name: "Buy the lifetime license" }).waitFor();
await shot("account");
await click("Buy the lifetime license");
await page.waitForURL(site + "/account?purchase=complete");
await visible("Thanks! Confirming your payment…");
stripe.pay();
const session = { id: stripe.state.session.id, object: "checkout.session" };
const paid = await stripe.deliver(origin, "evt_paid", "checkout.session.completed", session);
assert.equal(paid.status, 200);
await visible("You own the Rofoundry lifetime license.");
await shot("purchased");
await page.goto(site + "/sign-in?next=//example.invalid");
await page.waitForURL(site + "/account");
await input("Name").fill("Builder");
await click("Save name");
await visible("Name saved.");
const changed = crypto.randomUUID();
await input("Current password").fill(password);
await input("New password").fill(changed);
await input("Sign out other devices").uncheck();
const changeRequest = page.waitForRequest(origin + "/api/auth/change-password");
await click("Change password");
assert.equal((await changeRequest).postDataJSON().revokeOtherSessions, false);
await visible("Password changed.");
assert.equal(await input("Current password").inputValue(), "");
assert.equal(await input("New password").inputValue(), "");
assert(await input("Sign out other devices").isChecked());
assert.equal(await input("Name").inputValue(), "Builder");
await signOut();
await signIn(changed);
await visible(email);
assert.equal(await input("Name").inputValue(), "Builder");
await signOut();
await link("Forgot password?");
await input("Email").fill(email);
await shot("forgot-password");
await click("Send reset link");
await visible("If you have an account, check your email for a reset link.");
assert.equal(await input("Email").inputValue(), "");
await page.locator('button[type="submit"]:enabled').waitFor();
assert(hasChallenge());
await page.goto(emailLink(origin, messages.shift() ?? "").href);
const reset = crypto.randomUUID();
await input("New password").waitFor();
await shot("reset-password");
await input("New password").fill(reset);
await input("Confirm password").fill("mismatch");
await click("Reset password");
await visible("The passwords do not match.");
await page.locator('[role="alert"]:focus').waitFor();
assert.equal(await input("Confirm password").getAttribute("aria-invalid"), "true");
assert.equal(await input("New password").inputValue(), reset);
await shot("password-mismatch");
await input("New password").fill("mismatch");
await page.getByRole("alert").waitFor({ state: "hidden" });
await input("New password").fill(reset);
await visible("The passwords do not match.");
assert(await input("New password").evaluate((node) => node === document.activeElement));
await input("Confirm password").fill(reset);
await page.getByRole("alert").waitFor({ state: "hidden" });
await click("Reset password");
await visible("Password reset");
const code = await issueCode(origin, site);
await page.goto(code.verification_uri_complete);
await signIn(reset);
await visible(code.user_code);
await shot("device");
await click("Approve");
await visible("Device approved. Return to Rofoundry.");
const token = await approvedToken(origin, code.device_code);
const user = await me(origin, token);
assert.equal(user.email, email);
assert.equal(user.name, "Builder");
const denied = await issueCode(origin, site);
await page.goto(site + "/device");
await input("Device code").fill(denied.user_code);
await click("Check code");
await visible(denied.user_code);
await click("Deny");
await visible("Device denied. You can close this page.");
assert.deepEqual(errors, []);
console.log(
  "Auth smoke passed. Account, purchase, password change and reset, device approval, bearer /v1/me and denial.",
);
