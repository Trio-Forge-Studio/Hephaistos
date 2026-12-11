import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite-plus";

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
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

// Electron provides these at run time. Everything else is bundled, so the app ships no node_modules.
const isProvidedByElectron = (id: string) =>
  id === "electron" || id.startsWith("electron/") || id.startsWith("node:");

const electronBundle = {
  format: "cjs",
  platform: "node",
  outDir: "dist-electron",
  dts: false,
  sourcemap: true,
  outExtensions: () => ({ js: ".cjs" }),
} as const;

export default defineConfig({
  // The built page is loaded from a file URL, so asset paths must be relative.
  base: "./",
  plugins: [react(), tailwindcss(), contentSecurityPolicy()],
  server: { host: "127.0.0.1", port: 5183 },
  build: { outDir: "dist", emptyOutDir: true },
  pack: [
    {
      ...electronBundle,
      entry: { main: "src/main/main.ts" },
      clean: true,
      // Effect reads `import.meta.env` next to `process.env`. A CommonJS bundle has no `import.meta`.
      define: { "import.meta.env": "undefined" },
      outputOptions: { codeSplitting: false },
      deps: {
        alwaysBundle: (id) => !isProvidedByElectron(id),
        neverBundle: isProvidedByElectron,
        onlyBundle: false,
      },
    },
    {
      // A sandboxed preload cannot load other files, so it is one self-contained bundle.
      ...electronBundle,
      entry: { preload: "src/preload/preload.ts" },
      clean: false,
      deps: { neverBundle: ["electron"] },
    },
  ],
  test: {
    include: ["src/**/*.test.ts"],
  },
});
