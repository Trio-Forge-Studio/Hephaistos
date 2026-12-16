import { releaseDefine } from "@rofoundry/contracts/release";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite-plus";

import pack from "./pack.config.ts";

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "connect-src ws://127.0.0.1:* blob: story://local",
  "script-src 'self' 'wasm-unsafe-eval' story://local/host.js story://local/rur-web.js",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
].join("; ");

// Only for the built page. The dev server injects inline scripts for hot reload.
const contentSecurityPolicy = (): Plugin => ({
  name: "rofoundry:content-security-policy",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: { "http-equiv": "Content-Security-Policy", content: CONTENT_SECURITY_POLICY },
      injectTo: "head-prepend",
    },
  ],
});

const lucideIcons = {
  test: /lucide-react\/dist\/esm\/icons\//,
  includeDependenciesRecursively: false,
};

export default defineConfig({
  // The built page is loaded from a file URL, so asset paths must be relative.
  base: "./",
  define: releaseDefine(process.env.ROFOUNDRY_RELEASE_CHANNEL),
  plugins: [react({ compiler: { logDiagnostics: true } }), tailwindcss(), contentSecurityPolicy()],
  server: { host: "127.0.0.1", port: 5183 },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { ...lucideIcons, name: "lucide-entry", tags: ["$initial"], priority: 2 },
            { ...lucideIcons, name: "lucide-shared", minShareCount: 2, priority: 1 },
            {
              ...lucideIcons,
              debugName: "lucide-catalog",
              name(id) {
                return "lucide-" + id.split("/").at(-1)?.charAt(0);
              },
            },
          ],
        },
      },
    },
  },
  pack,
});
