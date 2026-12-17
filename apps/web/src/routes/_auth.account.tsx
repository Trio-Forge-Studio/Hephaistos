import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { auth, connectionError } from "@/auth";
import { field, Alert, AuthForm, Password } from "@/AuthForm";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { purchaseStatus, startPurchase, type PurchaseStatus } from "@/purchase";

export const Route = createFileRoute("/_auth/account")({ component: Account });

// Signing out empties the session before the page leaves for "/". The redirect for a signed-out visitor must not win that race.
let signingOut = false;

function Account() {
  const { data: session, isPending, error } = auth.useSession();
  useEffect(() => {
    if (!isPending && !error && !session && !signingOut) location.replace("/sign-in?next=/account");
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
        <Label>
          Name
          <Input
            name="name"
            autoComplete="name"
            defaultValue={name}
            key={name}
            required
            pattern=".*\S.*"
          />
        </Label>
      </AuthForm>
      <section className="border-t pt-6">
        <h2 className="mb-4 text-[1.55rem]">Change password</h2>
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
          <Label className="flex cursor-pointer items-center gap-2.5">
            <input
              className="size-[1.1rem] accent-primary"
              type="checkbox"
              name="revoke"
              autoComplete="off"
              defaultChecked
            />
            Sign out other devices
          </Label>
        </AuthForm>
      </section>
      <Purchases />
      <AuthForm
        submit="Sign out"
        secondary
        action={async () => {
          signingOut = true;
          const result = await auth.signOut();
          if (!result.error) location.replace("/");
          else signingOut = false;
          return result.error;
        }}
      />
    </>
  );
}

// Stripe confirms a payment by webhook, a few seconds after the buyer returns here.
const confirming = () => new URLSearchParams(location.search).get("purchase") === "complete";

function Purchases() {
  const [status, setStatus] = useState<PurchaseStatus | "failed">();
  const [waiting, setWaiting] = useState(confirming);
  useEffect(() => {
    let stopped = false;
    let attempts = 0;
    const load = async () => {
      const next = await purchaseStatus().catch(() => "failed" as const);
      if (stopped) return;
      setStatus(next);
      const pending = confirming() && (next === "failed" || !next.owned) && ++attempts < 20;
      setWaiting(pending);
      if (pending) setTimeout(load, 2000);
    };
    void load();
    return () => {
      stopped = true;
    };
  }, []);

  let body;
  if (status === "failed") body = <Alert>{connectionError}</Alert>;
  else if (!status || waiting) {
    body = (
      <p role="status">
        {waiting ? "Thanks! Confirming your payment…" : "Checking your purchases…"}
      </p>
    );
  } else if (status.owned) body = <p>You own the Rofoundry lifetime license.</p>;
  else if (status.open) {
    body = (
      <div className="grid gap-4">
        <p>
          One lifetime license for the Windows app: €119.99 or US$129.99, taxes included. You pay on
          a secure Stripe page.
        </p>
        <AuthForm
          submit="Buy the lifetime license"
          action={async () => {
            const result = await startPurchase();
            if ("message" in result) return result;
            location.assign(result.url);
            return null;
          }}
        />
      </div>
    );
  } else {
    body = (
      <>
        <p>You have no purchases yet.</p>
        <a className="text-primary hover:text-foreground" href="/#license">
          See the Rofoundry license
        </a>
      </>
    );
  }
  return (
    <section className="border-t pt-6">
      <h2 className="mb-4 text-[1.55rem]">Purchases</h2>
      {body}
    </section>
  );
}
