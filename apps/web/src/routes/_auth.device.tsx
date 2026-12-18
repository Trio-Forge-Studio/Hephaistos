import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { auth, connectionError } from "@/auth";
import { Alert, AuthForm } from "@/AuthForm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/_auth/device")({ component: Device });

type State =
  | { kind: "loading" }
  | { kind: "needs-code" }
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
    const value = new URLSearchParams(location.search).get("user_code") ?? "";
    void checkCode(value).then(
      (next) => {
        if (next) setState(next);
      },
      () => setState({ kind: "invalid", message: connectionError }),
    );
  }, []);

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
      {state.kind === "approved" && <p role="status">Device approved. Return to Rofoundry.</p>}
      {state.kind === "denied" && <p role="status">Device denied. You can close this page.</p>}
      {state.kind === "invalid" && <Alert>{state.message}</Alert>}
      {(state.kind === "needs-code" || state.kind === "invalid") && (
        <AuthForm
          defaultValues={{ code: "" }}
          submit="Check code"
          action={async ({ code }) => {
            const next = await checkCode(code);
            if (next) setState(next);
            return null;
          }}
        >
          {(Field) => (
            <Field name="code">
              {(field) => (
                <Label>
                  Device code
                  <Input
                    name={field.name}
                    value={field.state.value}
                    onChange={(event) => field.handleChange(event.target.value)}
                    onBlur={field.handleBlur}
                    autoComplete="one-time-code"
                    required
                  />
                </Label>
              )}
            </Field>
          )}
        </AuthForm>
      )}
      {(state.kind === "review" || state.kind === "deciding") && (
        <>
          <p>Signed in as {state.email}</p>
          <strong className="bg-muted p-4 text-center font-mono text-[length:clamp(1.7rem,8vw,2.25rem)] font-medium tracking-widest text-primary">
            {state.code}
          </strong>
          <p>
            Approve only if you started this sign-in and the code matches the one in your Rofoundry
            desktop app.
          </p>
          <fieldset className="grid min-w-0 grid-cols-2 gap-4" disabled={state.kind === "deciding"}>
            <Button type="button" onClick={() => void decide("approve")}>
              Approve
            </Button>
            <Button variant="secondary" type="button" onClick={() => void decide("deny")}>
              Deny
            </Button>
          </fieldset>
        </>
      )}
    </>
  );
}
