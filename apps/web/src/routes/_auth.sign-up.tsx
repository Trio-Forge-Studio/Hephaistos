import { createFileRoute } from "@tanstack/react-router";
import { ArrowRightIcon } from "lucide-react";
import { useState } from "react";

import { auth, authLink, verificationURL } from "@/auth";
import { field, AuthForm, Email, Name, Password, Resend } from "@/AuthForm";

export const Route = createFileRoute("/_auth/sign-up")({ component: SignUp });

function SignUp() {
  const [address, setAddress] = useState("");
  const signIn = (
    <p>
      Already have an account?{" "}
      <a className="font-medium text-primary hover:underline" href={authLink("/sign-in")}>
        Sign in
      </a>
    </p>
  );
  if (address)
    return (
      <>
        <h1>Check your email</h1>
        <p role="status">Open the link we sent to {address} to verify your email.</p>
        <Resend email={address} />
        {signIn}
      </>
    );
  return (
    <>
      <header className="mb-2 grid gap-3">
        <h1>Create an account</h1>
        {signIn}
      </header>
      <AuthForm
        submit={
          <>
            Create account <ArrowRightIcon aria-hidden="true" />
          </>
        }
        captcha
        action={async (data, options) => {
          const email = field(data, "email");
          const { error } = await auth.signUp.email(
            {
              name: field(data, "name").trim(),
              email,
              password: field(data, "password"),
              callbackURL: verificationURL(),
            },
            options,
          );
          if (!error) setAddress(email);
          return error;
        }}
      >
        <Name />
        <Email />
        <Password />
      </AuthForm>
    </>
  );
}
