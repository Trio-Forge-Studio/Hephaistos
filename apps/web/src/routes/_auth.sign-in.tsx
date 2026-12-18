import { createFileRoute } from "@tanstack/react-router";
import { ArrowRightIcon, CircleCheckIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { auth, authLink, nextPath } from "@/auth";
import { Alert, AuthForm, Email, Password, Resend } from "@/AuthForm";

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
      <header className="mb-2 grid gap-3">
        <h1>Welcome back</h1>
        <p>
          New to Rofoundry?{" "}
          <a className="font-medium text-primary hover:underline" href={authLink("/sign-up")}>
            Create an account
          </a>
        </p>
      </header>
      {query.has("error") ? (
        <Alert>This verification link is invalid or has expired. Sign in to request another.</Alert>
      ) : (
        query.get("verified") === "1" && (
          <p role="status" className="flex items-center gap-2 text-[#79d6ac]">
            <CircleCheckIcon className="size-5" aria-hidden="true" />
            Email verified
          </p>
        )
      )}
      <AuthForm
        defaultValues={{ email: "", currentPassword: "" }}
        submit={
          <>
            Sign in <ArrowRightIcon aria-hidden="true" />
          </>
        }
        action={async ({ email, currentPassword }) => {
          const { error } = await auth.signIn.email({ email, password: currentPassword });
          if (!error) location.replace(destination);
          setUnverified(error?.code === "EMAIL_NOT_VERIFIED" ? email : "");
          return error;
        }}
      >
        {(Field) => (
          <>
            <Field name="email">{(field) => <Email field={field} />}</Field>
            <Field name="currentPassword">{(field) => <Password field={field} recovery />}</Field>
          </>
        )}
      </AuthForm>
      {unverified && <Resend email={unverified} />}
    </>
  );
}
