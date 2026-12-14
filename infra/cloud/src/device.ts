const head = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hephaistos</title>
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
  <h1>Connect Hephaistos</h1>
  <p>Only approve a code that matches the one on your own device.</p>
  <label>Device code<input id="code" form="decision" required autocomplete="off"></label>
  <form id="account" method="post">
    <label>Email<input type="email" name="email" required autocomplete="email"></label>
    <label>Password<input type="password" name="password" required autocomplete="current-password"></label>
    <label>Name for a new account<input name="name" autocomplete="name"></label>
    <button value="sign-in">Sign in</button>
    <button value="sign-up">Sign up</button>
  </form>
  <p role="status"></p>
  <form id="decision" hidden>
    <button value="approve">Approve</button>
    <button value="deny">Deny</button>
  </form>
</main>
<script>
  const code = document.querySelector("#code");
  const account = document.querySelector("#account");
  const decision = document.querySelector("#decision");
  ${actions}
  code.value = new URLSearchParams(location.search).get("user_code") || "";

  account.onsubmit = async event => {
    event.preventDefault();
    const action = event.submitter.value;
    const { name, email, password } = Object.fromEntries(new FormData(account));
    if (action === "sign-up" && !name.trim()) {
      statusLine.textContent = "Enter your name to sign up.";
      return;
    }
    try {
      const { user } = await auth(action + "/email", action === "sign-up" ? { name, email, password } : { email, password });
      account.reset();
      account.hidden = true;
      statusLine.textContent = "Signed in as " + user.email;
      decision.hidden = false;
    } catch (error) { statusLine.textContent = error.message; }
  };

  decision.onsubmit = async event => {
    event.preventDefault();
    const action = event.submitter.value;
    const userCode = code.value.trim();
    try {
      await auth("device?user_code=" + encodeURIComponent(userCode));
      await auth("device/" + action, { userCode });
      decision.hidden = true;
      code.disabled = true;
      statusLine.textContent = action === "approve" ? "Approved. Return to Hephaistos." : "Access denied.";
    } catch (error) { statusLine.textContent = error.message; }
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
