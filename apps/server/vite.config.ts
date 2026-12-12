import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: { server: "src/main.ts" },
    format: "cjs",
    platform: "node",
    outDir: "dist",
    clean: true,
    dts: false,
    sourcemap: true,
    outExtensions: () => ({ js: ".cjs" }),
    define: { "import.meta.env": "undefined" },
    outputOptions: { codeSplitting: false },
    deps: {
      alwaysBundle: (id) => !id.startsWith("node:") && id !== "@anthropic-ai/claude-agent-sdk",
      onlyBundle: false,
    },
  },
  test: { include: ["src/**/*.test.ts"] },
});
