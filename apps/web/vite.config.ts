import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  build: { outDir: process.env.ROFOUNDRY_AUTH_SMOKE ? ".headless/auth" : "dist" },
  // Prerendering fetches from this server in the same process. On "localhost", a render that
  // blocks the event loop can expire Node's IPv6 attempt and send the fetch to an IPv4 port
  // nobody listens on.
  preview: { host: "127.0.0.1" },
  plugins: [
    tanstackStart({ prerender: { enabled: true, crawlLinks: false, autoSubfolderIndex: false } }),
    react(),
    tailwindcss(),
  ],
});
