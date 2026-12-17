import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { auth } from "@/auth";
import { field, Alert, AuthForm, Password } from "@/AuthForm";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/_auth/reset-password")({ component: ResetPassword });

function ResetPassword() {
  const [changed, setChanged] = useState(false);
  const query = new URLSearchParams(location.search);
  const token = query.get("token");
  if (!token || query.has("error"))
    return (
      <>
        <h1>Reset password</h1>
        <Alert>This link is invalid or has expired.</Alert>
        <a className="text-primary hover:text-foreground" href="/forgot-password">
          Request a new link
        </a>
      </>
    );
  if (changed)
    return (
      <>
        <h1>Password reset</h1>
        <p role="status">You can now sign in with your new password.</p>
        <a className={buttonVariants()} href="/sign-in">
          Sign in
        </a>
      </>
    );
  return (
    <>
      <h1>Reset password</h1>
      <AuthForm
        submit="Reset password"
        action={async (data) => {
          const newPassword = field(data, "password");
          if (newPassword !== data.get("confirm"))
            return { message: "The passwords do not match." };
          const { error } = await auth.resetPassword({ token, newPassword });
          if (!error) setChanged(true);
          return error;
        }}
      >
        <Password label="New password" />
        <Label>
          Confirm password
          <Input type="password" name="confirm" required autoComplete="new-password" />
        </Label>
      </AuthForm>
    </>
  );
}
