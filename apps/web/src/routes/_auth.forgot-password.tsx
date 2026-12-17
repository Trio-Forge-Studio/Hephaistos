import { createFileRoute } from "@tanstack/react-router";
import { auth } from "@/auth";
import { field, AuthForm, Email } from "@/AuthForm";

export const Route = createFileRoute("/_auth/forgot-password")({ component: ForgotPassword });

function ForgotPassword() {
  return (
    <>
      <h1>Forgot password?</h1>
      <p>Enter the email you use for Rofoundry.</p>
      <AuthForm
        submit="Send reset link"
        captcha
        done="If you have an account, check your email for a reset link."
        action={async (data, options) => {
          const { error } = await auth.requestPasswordReset(
            {
              email: field(data, "email"),
              redirectTo: location.origin + "/reset-password",
            },
            options,
          );
          return error?.status === 502 ? null : error;
        }}
      >
        <Email />
      </AuthForm>
      <a className="text-primary hover:text-foreground" href="/sign-in">
        Back to sign in
      </a>
    </>
  );
}
