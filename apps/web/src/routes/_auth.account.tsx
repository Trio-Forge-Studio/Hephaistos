import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { auth, connectionError } from "../auth.ts";
import { field, Alert, AuthForm, Password } from "../AuthForm.tsx";

export const Route = createFileRoute("/_auth/account")({ component: Account });

function Account() {
  const { data: session, isPending, error } = auth.useSession();
  useEffect(() => {
    if (!isPending && !error && !session) location.replace("/sign-in?next=/account");
  }, [isPending, error, session]);
  if (error) return <Alert>{connectionError}</Alert>;
  if (!session) return <p role="status">Checking your session…</p>;
  const { name, email } = session.user;
  return (
    <>
      <h1>Your account</h1>
      <p>{email}</p>
      <AuthForm
        submit="Save name"
        done="Name saved."
        action={async (data) => (await auth.updateUser({ name: field(data, "name").trim() })).error}
      >
        <label>
          Name
          <input
            name="name"
            autoComplete="name"
            defaultValue={name}
            key={name}
            required
            pattern=".*\S.*"
          />
        </label>
      </AuthForm>
      <section>
        <h2>Change password</h2>
        <AuthForm
          submit="Change password"
          done="Password changed."
          action={async (data) =>
            (
              await auth.changePassword({
                currentPassword: field(data, "currentPassword"),
                newPassword: field(data, "password"),
                revokeOtherSessions: data.has("revoke"),
              })
            ).error
          }
        >
          <Password label="Current password" current />
          <Password label="New password" />
          <label className="check">
            <input type="checkbox" name="revoke" autoComplete="off" defaultChecked />
            Sign out other devices
          </label>
        </AuthForm>
      </section>
      <section>
        <h2>Purchases</h2>
        <p>You have no purchases yet.</p>
        <a href="/#license">See the Rofoundry license</a>
      </section>
      <AuthForm
        submit="Sign out"
        secondary
        action={async () => {
          const result = await auth.signOut();
          if (!result.error) location.replace("/");
          return result.error;
        }}
      />
    </>
  );
}
