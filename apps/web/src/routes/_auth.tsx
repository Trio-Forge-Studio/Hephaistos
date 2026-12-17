import { useEffect } from "react";
import { ClientOnly, Outlet, createFileRoute } from "@tanstack/react-router";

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
    <main className="auth">
      <a className="brand" href="/" aria-label="Rofoundry home">
        <img src="/horizontal-dark.svg" width="172" height="32" alt="Rofoundry" />
      </a>
      <ClientOnly fallback={<p role="status">Loading…</p>}>
        <AccountPage />
      </ClientOnly>
    </main>
  );
}
