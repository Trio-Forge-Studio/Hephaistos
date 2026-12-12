import { defineConfig } from "vite-plus";

import pack from "./pack.config.ts";

export default defineConfig({
  pack,
  test: { include: ["src/**/*.test.ts"] },
});
