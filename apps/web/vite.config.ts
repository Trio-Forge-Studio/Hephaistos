import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  build: { outDir: process.env.ROFOUNDRY_AUTH_SMOKE ? ".headless/auth" : "dist" },
  plugins: [
    tanstackStart({ prerender: { enabled: true, crawlLinks: false, autoSubfolderIndex: false } }),
    react(),
    tailwindcss(),
  ],
});
