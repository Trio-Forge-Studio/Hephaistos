import { useEffect } from "react";
import { ClientOnly, Outlet, createFileRoute } from "@tanstack/react-router";

import { Card } from "@/components/ui/card";

export const Route = createFileRoute("/_auth")({
  head: () => ({
    meta: [
      { title: "Rofoundry account" },
      { name: "robots", content: "noindex" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: AccountLayout,
});

function AccountPage() {
  const redirect = location.hostname === "www.rofoundry.com";
  useEffect(() => {
    if (redirect) {
      const url = new URL(location.href);
      url.hostname = "rofoundry.com";
      location.replace(url);
    }
  }, [redirect]);
  return redirect ? <p role="status">Opening your account…</p> : <Outlet />;
}

function AccountLayout() {
  return (
    <main className="mx-auto mt-[clamp(2rem,10svh,7rem)] mb-16 max-w-[27.5rem] px-5">
      <a className="mb-10 inline-block" href="/" aria-label="Rofoundry home">
        <img src="/horizontal-dark.svg" width="172" height="32" alt="Rofoundry" />
      </a>
      <Card className="grid gap-5 overflow-visible p-0 wrap-anywhere [&_h1]:text-[length:clamp(2rem,8vw,2.6rem)] [&_h1]:tracking-tight [&_p]:text-base [&_p:not([role])]:text-muted-foreground">
        <ClientOnly fallback={<p role="status">Loading…</p>}>
          <AccountPage />
        </ClientOnly>
      </Card>
    </main>
  );
}
