import { strict as effectStrict } from "@effect/tsgo/oxlint-presets";
import { defineConfig } from "vite-plus";

const GENERATED = [
  "**/dist/**",
  "**/dist-electron/**",
  "**/node_modules/**",
  "pnpm-lock.yaml",
  "**/routeTree.gen.ts",
];

export default defineConfig({
  fmt: {
    // Drizzle Kit writes the migrations and their snapshots.
    ignorePatterns: [...GENERATED, "apps/server/drizzle/**", "apps/cloud/drizzle/**"],
    sortPackageJson: {},
  },
  lint: {
    ignorePatterns: GENERATED,
    // Only the Effect build of Oxlint knows the Effect plugin, so lint runs through `effect-tsgo vp`.
    plugins: ["eslint", "oxc", "react", "unicorn", "typescript", ...(effectStrict.plugins ?? [])],
    // A rule is an error or it is off. Nobody fixes a warning.
    categories: {
      correctness: "error",
      suspicious: "error",
      perf: "error",
    },
    rules: {
      ...effectStrict.rules,
      // Atoms, the SQL client and the Node runtime are all marked unstable in Effect 4.2. We use them on purpose.
      "effecttsgo/unstable-api-usage": "off",
      "effecttsgo/experimental-api-usage": "off",
      "effecttsgo/schema-class-missing-brand": "off",
      // The JSX runtime imports React by itself.
      "react/react-in-jsx-scope": "off",
      // Effect code closes over values inside `Effect.sync` and `acquireRelease` callbacks all the time.
      "unicorn/consistent-function-scoping": "off",
    },
    overrides: [
      {
        // A test is its own entry point: it builds its layers and provides them itself.
        files: ["**/*.test.ts"],
        rules: { "effecttsgo/strict-effect-provide": "off" },
      },
    ],
    options: {
      reportUnusedDisableDirectives: "error",
      typeAware: true,
      typeCheck: true,
    },
  },
});
