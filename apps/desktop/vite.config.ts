import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite-plus";

import pack from "./pack.config.ts";

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "connect-src ws://127.0.0.1:* blob:",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
].join("; ");

// Only for the built page. The dev server injects inline scripts for hot reload.
const contentSecurityPolicy = (): Plugin => ({
  name: "hephaistos:content-security-policy",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: { "http-equiv": "Content-Security-Policy", content: CONTENT_SECURITY_POLICY },
      injectTo: "head-prepend",
    },
  ],
});

export default defineConfig({
  // The built page is loaded from a file URL, so asset paths must be relative.
  base: "./",
  plugins: [react({ compiler: { logDiagnostics: true } }), tailwindcss(), contentSecurityPolicy()],
  server: { host: "127.0.0.1", port: 5183 },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "lucide-shared",
              test: /lucide-react\/dist\/esm\/icons\//,
              minShareCount: 2,
              includeDependenciesRecursively: false,
              priority: 1,
            },
            {
              debugName: "lucide-catalog",
              test: /lucide-react\/dist\/esm\/icons\//,
              includeDependenciesRecursively: false,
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
