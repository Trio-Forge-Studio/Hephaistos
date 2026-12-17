import { useEffect, useRef, useState, type ReactNode } from "react";
import { auth, connectionError, errorMessage, verificationURL } from "./auth.ts";

type Status =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "error"; message: string }
  | { kind: "done" };

export function Alert({ children }: { children: ReactNode }) {
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    alert.current?.focus();
  }, []);
  return (
    <p role="alert" tabIndex={-1} ref={alert}>
      {children}
    </p>
  );
}

export function field(data: FormData, name: string) {
  const value = data.get(name);
  return typeof value === "string" ? value : "";
}

export function AuthForm({
  children,
  submit,
  done,
  secondary = false,
  action,
}: {
  children?: ReactNode;
  submit: string;
  done?: ReactNode;
  secondary?: boolean;
  action: (
    data: FormData,
  ) => Promise<{ code?: string | undefined; message?: string | undefined } | null>;
}) {
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const pending = status.kind === "pending";
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        setStatus({ kind: "pending" });
        try {
          const error = await action(data);
          if (error) {
            setStatus({ kind: "error", message: errorMessage(error) });
          } else {
            form.reset();
            setStatus({ kind: "done" });
          }
        } catch {
          setStatus({ kind: "error", message: connectionError });
        }
      }}
    >
      <fieldset disabled={pending}>
        {children}
        <button className={secondary ? "secondary" : "button"} type="submit">
          {pending ? "Please wait…" : submit}
        </button>
      </fieldset>
      {status.kind === "error" && <Alert>{status.message}</Alert>}
      {status.kind === "done" && done && <p role="status">{done}</p>}
    </form>
  );
}

export function Email() {
  return (
    <label>
      Email
      <input type="email" name="email" autoComplete="email" required />
    </label>
  );
}

export function Password({
  label = "Password",
  current = false,
}: {
  label?: string;
  current?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        type="password"
        name={current ? "currentPassword" : "password"}
        autoComplete={current ? "current-password" : "new-password"}
        minLength={current ? undefined : 8}
        maxLength={128}
        required
      />
    </label>
  );
}

export function Resend({ email }: { email: string }) {
  return (
    <AuthForm
      submit="Resend verification email"
      done="Check your email for a new link."
      action={async () =>
        (await auth.sendVerificationEmail({ email, callbackURL: verificationURL() })).error
      }
    />
  );
}
