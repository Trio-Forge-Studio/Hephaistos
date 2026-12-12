import { defineConfig } from "vite-plus/pack";

export default defineConfig({
  entry: { server: "src/main.ts" },
  format: "cjs",
  platform: "node",
  outDir: "dist",
  clean: true,
  dts: false,
  sourcemap: true,
  outExtensions: () => ({ js: ".cjs" }),
  define: { "import.meta.env": "undefined" },
  minify: true,
  outputOptions: { codeSplitting: false, charset: "ascii", keepNames: true },
  deps: {
    alwaysBundle: (id) => !id.startsWith("node:") && id !== "@anthropic-ai/claude-agent-sdk",
    onlyBundle: false,
  },
});
