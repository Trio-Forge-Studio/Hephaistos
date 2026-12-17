import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { auth, connectionError } from "../auth.ts";
import { field, Alert } from "../AuthForm.tsx";

export const Route = createFileRoute("/_auth/device")({ component: Device });

type State =
  | { kind: "loading" }
  | { kind: "needs-code" }
  | { kind: "checking"; code: string }
  | { kind: "review" | "deciding"; code: string; email: string }
  | { kind: "approved" | "denied" }
  | { kind: "invalid"; message: string };

const invalid = {
  kind: "invalid",
  message: "This code is invalid or has expired. Request a new code in Rofoundry.",
} as const;

async function checkCode(value: string): Promise<State | null> {
  const code = value.replace(/[\s-]/g, "").toUpperCase();
  const { data: session, error } = await auth.getSession();
  if (error) return { kind: "invalid", message: connectionError };
  if (!session) {
    const next = code ? "/device?user_code=" + encodeURIComponent(code) : "/device";
    location.replace("/sign-in?next=" + encodeURIComponent(next));
    return null;
  }
  if (!code) return { kind: "needs-code" };
  const { data } = await auth.device({ query: { user_code: code } });
  if (data?.client_id !== "rofoundry-desktop") return invalid;
  if (data.status === "approved" || data.status === "denied") return { kind: data.status };
  if (data.status !== "pending") return invalid;
  return { kind: "review", code, email: session.user.email };
}

function Device() {
  const [state, setState] = useState<State>({ kind: "loading" });
  useEffect(() => {
    if (state.kind !== "loading" && state.kind !== "checking") return;
    const value =
      state.kind === "checking"
        ? state.code
        : (new URLSearchParams(location.search).get("user_code") ?? "");
    void checkCode(value).then(
      (next) => {
        if (next) setState(next);
      },
      () => setState({ kind: "invalid", message: connectionError }),
    );
  }, [state]);

  async function decide(action: "approve" | "deny") {
    if (state.kind !== "review") return;
    setState({ ...state, kind: "deciding" });
    try {
      const session = await auth.getSession();
      if (session.data?.user.email !== state.email) {
        setState({
          kind: "invalid",
          message: "Your account changed. Sign in again and check the code.",
        });
        return;
      }
      const result = await auth.device[action]({ userCode: state.code });
      setState(result.error ? invalid : { kind: action === "approve" ? "approved" : "denied" });
    } catch {
      setState({ kind: "invalid", message: connectionError });
    }
  }

  return (
    <>
      <h1>Connect a device</h1>
      {state.kind === "loading" && <p role="status">Checking your session…</p>}
      {state.kind === "checking" && <p role="status">Checking your code…</p>}
      {state.kind === "approved" && <p role="status">Device approved. Return to Rofoundry.</p>}
      {state.kind === "denied" && <p role="status">Device denied. You can close this page.</p>}
      {state.kind === "invalid" && <Alert>{state.message}</Alert>}
      {(state.kind === "needs-code" || state.kind === "invalid") && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setState({ kind: "checking", code: field(new FormData(event.currentTarget), "code") });
          }}
        >
          <label>
            Device code
            <input name="code" autoComplete="one-time-code" required />
          </label>
          <button className="button" type="submit">
            Check code
          </button>
        </form>
      )}
      {(state.kind === "review" || state.kind === "deciding") && (
        <>
          <p>Signed in as {state.email}</p>
          <strong className="device-code">{state.code}</strong>
          <p>
            Approve only if you started this sign-in and the code matches the one in your Rofoundry
            desktop app.
          </p>
          <fieldset className="decision" disabled={state.kind === "deciding"}>
            <button className="button" type="button" onClick={() => void decide("approve")}>
              Approve
            </button>
            <button className="secondary" type="button" onClick={() => void decide("deny")}>
              Deny
            </button>
          </fieldset>
        </>
      )}
    </>
  );
}
