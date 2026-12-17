import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { auth, authLink, verificationURL } from "@/auth";
import { field, AuthForm, Email, Password, Resend } from "@/AuthForm";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/_auth/sign-up")({ component: SignUp });

function SignUp() {
  const [address, setAddress] = useState("");
  return (
    <>
      {address ? (
        <>
          <h1>Check your email</h1>
          <p role="status">Open the link we sent to {address} to verify your email.</p>
          <Resend email={address} />
        </>
      ) : (
        <>
          <h1>Create an account</h1>
          <AuthForm
            submit="Create account"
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
            <Label>
              Name
              <Input name="name" autoComplete="name" required pattern=".*\S.*" />
            </Label>
            <Email />
            <Password />
            <small className="-mt-2.5 text-sm text-muted-foreground">
              Use at least 8 characters.
            </small>
          </AuthForm>
        </>
      )}
      <p>
        Already have an account?{" "}
        <a className="text-primary hover:text-foreground" href={authLink("/sign-in")}>
          Sign in
        </a>
      </p>
    </>
  );
}
