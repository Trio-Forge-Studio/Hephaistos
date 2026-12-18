import { createFileRoute } from "@tanstack/react-router";
import { auth } from "@/auth";
import { AuthForm, Email } from "@/AuthForm";

export const Route = createFileRoute("/_auth/forgot-password")({ component: ForgotPassword });

function ForgotPassword() {
  return (
    <>
      <h1>Forgot password?</h1>
      <p>Enter the email you use for Rofoundry.</p>
      <AuthForm
        defaultValues={{ email: "" }}
        submit="Send reset link"
        captcha="on-mount"
        done="If you have an account, check your email for a reset link."
        action={async ({ email }, options) => {
          const { error } = await auth.requestPasswordReset(
            {
              email,
              redirectTo: location.origin + "/reset-password",
            },
            options,
          );
          return error?.status === 502 ? null : error;
        }}
      >
        {(Field) => <Field name="email">{(field) => <Email field={field} />}</Field>}
      </AuthForm>
      <a className="text-primary hover:text-foreground" href="/sign-in">
        Back to sign in
      </a>
    </>
  );
}
