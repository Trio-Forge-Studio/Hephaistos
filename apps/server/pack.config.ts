import { releaseDefine } from "@rofoundry/contracts/release";
import { defineConfig, type UserConfig } from "vite-plus/pack";
import { cloudDefine } from "./src/telemetry/config.ts";
import desktop from "../desktop/package.json" with { type: "json" };

const external = new Set(["@anthropic-ai/claude-agent-sdk", "transcribe-cpp", "koffi"]);

const bundle = {
  format: "cjs",
  platform: "node",
  outDir: "dist",
  dts: false,
  sourcemap: true,
  outExtensions: () => ({ js: ".cjs" }),
  define: {
    ...releaseDefine(process.env.ROFOUNDRY_RELEASE_CHANNEL),
    ...cloudDefine(process.env.ROFOUNDRY_CLOUD_URL),
    ROFOUNDRY_BUILD_VERSION: JSON.stringify(desktop.version),
    "import.meta.env": "undefined",
  },
  minify: true,
  outputOptions: { codeSplitting: false, charset: "ascii", keepNames: true },
  deps: {
    alwaysBundle: (id) =>
      !id.startsWith("node:") && !external.has(id) && !id.startsWith("@transcribe-cpp/"),
    onlyBundle: false,
  },
} satisfies UserConfig;

export default defineConfig([
  { ...bundle, entry: { server: "src/main.ts" }, clean: true },
  { ...bundle, entry: { speechWorker: "src/speech/engineWorker.ts" }, clean: false },
]);
