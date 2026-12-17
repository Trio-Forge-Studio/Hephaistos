import { createFileRoute } from "@tanstack/react-router";
import { auth } from "../auth.ts";
import { field, AuthForm, Email } from "../AuthForm.tsx";

export const Route = createFileRoute("/_auth/forgot-password")({ component: ForgotPassword });

function ForgotPassword() {
  return (
    <>
      <h1>Forgot password?</h1>
      <p>Enter the email you use for Rofoundry.</p>
      <AuthForm
        submit="Send reset link"
        done="If you have an account, check your email for a reset link."
        action={async (data) => {
          await auth.requestPasswordReset({
            email: field(data, "email"),
            redirectTo: location.origin + "/reset-password",
          });
          return null;
        }}
      >
        <Email />
      </AuthForm>
      <a href="/sign-in">Back to sign in</a>
    </>
  );
}
