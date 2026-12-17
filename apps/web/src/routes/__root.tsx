import { HeadContent, Scripts, createRootRoute } from "@tanstack/react-router";

import styles from "@/styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "UTF-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "color-scheme", content: "dark" },
      { name: "robots", content: "index, follow" },
      { name: "theme-color", content: "#0a0a09" },
    ],
    links: [
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "stylesheet", href: styles },
    ],
  }),
  shellComponent: Shell,
});

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body id="top">
        {children}
        <Scripts />
      </body>
    </html>
  );
}
