import { releaseDefine } from "@rofoundry/contracts/release";
import { defineConfig } from "vite-plus/pack";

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

export default defineConfig([
  {
    ...electronBundle,
    entry: { main: "src/main/main.ts" },
    clean: true,
    // Effect reads `import.meta.env` next to `process.env`. A CommonJS bundle has no `import.meta`.
    define: {
      ...releaseDefine(process.env.ROFOUNDRY_RELEASE_CHANNEL),
      "import.meta.env": "undefined",
    },
    minify: true,
    outputOptions: { codeSplitting: false, charset: "ascii", keepNames: true },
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
]);
