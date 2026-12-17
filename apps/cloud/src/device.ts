const head = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rofoundry</title>
<style>
  body { color-scheme: light dark; background: Canvas; color: CanvasText; font: 1rem/1.5 system-ui; margin: 8vh auto; max-width: 24rem; padding: 1rem }
  label, input { display: block; width: 100%; box-sizing: border-box }
  input, button { font: inherit; margin: .25rem 0 1rem; padding: .5rem; border-radius: .4rem; border: 1px solid GrayText }
  button { cursor: pointer; padding-inline: 1rem }
  button:first-of-type { background: #394ac1; color: white; border-color: transparent }
  #code { font: bold 1.4rem monospace; letter-spacing: .12em }
</style>`;

const actions = `
  const statusLine = document.querySelector("[role=status]");

  async function auth(path, data) {
    const response = await fetch("/api/auth/" + path, data && {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error_description || result.message || "Request failed");
    return result;
  }
`;

export const devicePage = `${head}
<main>
  <h1>Connect Rofoundry</h1>
  <p>Only approve a code that matches the one on your own device.</p>
  <label>Device code<input id="code" autocomplete="off"></label>
  <form id="account" method="post">
    <label>Email<input type="email" name="email" required autocomplete="email"></label>
    <label>Password<input type="password" name="password" required autocomplete="current-password"></label>
    <label>Name for a new account<input name="name" autocomplete="name"></label>
    <button value="sign-in">Sign in</button>
    <button value="sign-up">Sign up</button>
    <button value="reset" formnovalidate>Forgot password?</button>
    <button value="resend" formnovalidate>Resend verification</button>
  </form>
  <p role="status"></p>
  <div id="decision" hidden>
    <button type="button" value="approve">Approve</button>
    <button type="button" value="deny">Deny</button>
  </div>
</main>
<script>
  const code = document.querySelector("#code");
  const account = document.querySelector("#account");
  const decision = document.querySelector("#decision");
  ${actions}
  const params = new URLSearchParams(location.search);
  code.value = params.get("user_code") || "";
  if (params.has("error")) statusLine.textContent = "Verification failed. Request a new link.";
  else if (params.has("verified")) statusLine.textContent = code.value
    ? "Email verified. Sign in to approve this device."
    : "Email verified. You can close this page. Sign in here when Rofoundry shows you a device code.";

  let reviewed;
  function review(user) {
    reviewed = user.email;
    account.hidden = true;
    decision.hidden = false;
    statusLine.textContent = "Signed in as " + user.email + ". Approve only a request you started in Rofoundry.";
  }
  auth("get-session").then(session => session && review(session.user), () => {});

  account.onsubmit = async event => {
    event.preventDefault();
    const action = event.submitter.value;
    if (!account.elements.email.reportValidity()) return;
    const { name, email, password } = Object.fromEntries(new FormData(account));
    if (action === "sign-up" && !name.trim()) {
      statusLine.textContent = "Enter your name to sign up.";
      return;
    }
    try {
      const query = code.value.trim() ? "?user_code=" + encodeURIComponent(code.value.trim()) : "";
      const callbackURL = "/device" + query;
      if (action === "reset") {
        await auth("request-password-reset", { email, redirectTo: "/reset-password" + query });
        statusLine.textContent = "If you have an account, check your email for a reset link.";
        return;
      }
      if (action === "sign-up" || action === "resend") {
        if (action === "sign-up") await auth("sign-up/email", { name, email, password, callbackURL });
        else await auth("send-verification-email", { email, callbackURL });
        account.elements.password.value = "";
        statusLine.textContent = "Check your email for a verification link, then sign in.";
        return;
      }
      const { user } = await auth("sign-in/email", { email, password });
      account.reset();
      review(user);
    } catch (error) { statusLine.textContent = error.message; }
  };

  decision.onclick = async event => {
    const action = event.target.value;
    if (!action) return;
    const userCode = code.value.trim();
    if (!userCode) {
      statusLine.textContent = "Enter the code shown in Rofoundry.";
      return;
    }
    const buttons = decision.querySelectorAll("button");
    buttons.forEach(button => { button.disabled = true; });
    try {
      const session = await auth("get-session");
      if (session?.user.email !== reviewed) {
        decision.hidden = true;
        account.hidden = false;
        statusLine.textContent = "The signed-in account changed. Sign in again.";
        return;
      }
      await auth("device?user_code=" + encodeURIComponent(userCode));
      await auth("device/" + action, { userCode });
      decision.hidden = true;
      code.disabled = true;
      statusLine.textContent = action === "approve" ? "Approved. Return to Rofoundry." : "Access denied.";
    } catch (error) { statusLine.textContent = error.message; }
    finally { buttons.forEach(button => { button.disabled = false; }); }
  };
</script>
</html>`;

export const resetPage = `${head}
<main>
  <h1>Reset password</h1>
  <form method="post">
    <label>New password<input type="password" name="password" required minlength="8" autocomplete="new-password"></label>
    <button>Set password</button>
  </form>
  <p role="status"></p>
  <a href="/device">Return to sign in</a>
</main>
<script>
  ${actions}
  const params = new URLSearchParams(location.search);
  const token = params.get("token");
  const code = params.get("user_code");
  const form = document.querySelector("form");
  if (code) document.querySelector("a").href = "/device?user_code=" + encodeURIComponent(code);
  if (!token) {
    form.hidden = true;
    statusLine.textContent = "This link is invalid or expired. Request a new reset link.";
  }
  form.onsubmit = async event => {
    event.preventDefault();
    try {
      await auth("reset-password", { token, newPassword: form.elements.password.value });
      form.reset();
      form.hidden = true;
      statusLine.textContent = "Password changed. Sign in with your new password.";
    } catch (error) { statusLine.textContent = error.message; }
  };
</script>
</html>`;
