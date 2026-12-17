import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { auth, authLink, nextPath } from "@/auth";
import { field, Alert, AuthForm, Email, Password, Resend } from "@/AuthForm";

export const Route = createFileRoute("/_auth/sign-in")({ component: SignIn });

function SignIn() {
  const [unverified, setUnverified] = useState("");
  const { data: session, isPending } = auth.useSession();
  const destination = nextPath() ?? "/account";
  useEffect(() => {
    if (session) location.replace(destination);
  }, [session, destination]);
  if (isPending || session) return <p role="status">Checking your session…</p>;
  const query = new URLSearchParams(location.search);
  return (
    <>
      <h1>Sign in</h1>
      {query.has("error") ? (
        <Alert>This verification link is invalid or has expired. Sign in to request another.</Alert>
      ) : (
        query.get("verified") === "1" && <p role="status">Email verified</p>
      )}
      <AuthForm
        submit="Sign in"
        action={async (data) => {
          const email = field(data, "email");
          const { error } = await auth.signIn.email({
            email,
            password: field(data, "currentPassword"),
          });
          if (!error) location.replace(destination);
          setUnverified(error?.code === "EMAIL_NOT_VERIFIED" ? email : "");
          return error;
        }}
      >
        <Email />
        <Password current />
      </AuthForm>
      {unverified && <Resend email={unverified} />}
      <div className="flex flex-wrap justify-between gap-2">
        <a className="text-primary hover:text-foreground" href="/forgot-password">
          Forgot password?
        </a>
        <a className="text-primary hover:text-foreground" href={authLink("/sign-up")}>
          Create an account
        </a>
      </div>
    </>
  );
}
