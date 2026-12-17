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

function AccountLayout() {
  return (
    <main className="auth">
      <a className="brand" href="/" aria-label="Rofoundry home">
        <img src="/horizontal-dark.svg" width="172" height="32" alt="Rofoundry" />
      </a>
      <ClientOnly fallback={<p role="status">Loading…</p>}>
        <Outlet />
      </ClientOnly>
    </main>
  );
}
