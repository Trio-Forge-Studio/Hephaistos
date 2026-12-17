import { useEffect, useRef, useState, type ReactNode } from "react";

import { auth, connectionError, errorMessage, verificationURL } from "@/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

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
    <p className="text-destructive" role="alert" tabIndex={-1} ref={alert}>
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
      className="grid gap-4"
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
      <fieldset className="grid min-w-0 gap-4" disabled={pending}>
        {children}
        <Button variant={secondary ? "secondary" : "default"} type="submit">
          {pending ? "Please wait…" : submit}
        </Button>
      </fieldset>
      {status.kind === "error" && <Alert>{status.message}</Alert>}
      {status.kind === "done" && done && <p role="status">{done}</p>}
    </form>
  );
}

export function Email() {
  return (
    <Label>
      Email
      <Input type="email" name="email" autoComplete="email" required />
    </Label>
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
    <Label>
      {label}
      <Input
        type="password"
        name={current ? "currentPassword" : "password"}
        autoComplete={current ? "current-password" : "new-password"}
        minLength={current ? undefined : 8}
        maxLength={128}
        required
      />
    </Label>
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
