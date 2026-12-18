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
const mobile = { width: 360, height: 800 };
await using page = await browser.newPage({ viewport: mobile });
page.setDefaultTimeout(10000);
const errors: string[] = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
const input = (name: string) => page.getByLabel(name, { exact: true });
const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
const link = (name: string) => page.getByRole("link", { name, exact: true }).click();
const visible = (text: string) => page.getByText(text, { exact: true }).waitFor();
async function shot(name: string, layout: "mobile" | "desktop" = "mobile") {
  const desktop = layout === "desktop";
  if (desktop) await page.setViewportSize({ width: 1440, height: 900 });
  if (name === "sign-up" || name === "forgot-password") {
    await page.locator('button[type="submit"]:enabled').waitFor();
    assert(
      page.frames().some((frame) => frame.url().startsWith("https://challenges.cloudflare.com/")),
    );
  }
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
  if (desktop)
    await page.locator("picture img").evaluate((image: HTMLImageElement) => image.decode());
  const path = resolve("../../.headless/auth", name + (desktop ? "-desktop.png" : ".png"));
  await page.screenshot({ path, fullPage: true, animations: "disabled" });
  console.log(path);
  if (desktop) await page.setViewportSize(mobile);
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
await checkPasswordVisibility();
await input("Name").fill("Player");
await input("Email").fill(email);
await shot("sign-up");
await input("Password").fill(password);
await click("Create account");
await visible("Check your email");
assert.equal(messages.length, 1);
await click("Resend verification email");
await visible("Check your email for a new link.");
assert.equal(messages.length, 2);
messages.shift();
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
await click("Change password");
await visible("Password changed.");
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
await page.goto(emailLink(origin, messages.shift() ?? "").href);
const reset = crypto.randomUUID();
await input("New password").waitFor();
await shot("reset-password");
await input("New password").fill(reset);
await input("Confirm password").fill("mismatch");
await click("Reset password");
await visible("The passwords do not match.");
assert(await page.getByRole("alert").evaluate((node) => node === document.activeElement));
await input("Confirm password").fill(reset);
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
