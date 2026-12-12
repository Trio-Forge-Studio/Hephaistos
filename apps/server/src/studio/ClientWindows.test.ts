import { expect, it } from "vitest";
import { captureClient } from "./ClientWindows.ts";

const request = { marker: "00112233445566778899aabb", width: 800, height: 600, durationMs: 0 };

it.each([0, -1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
  "refuses invalid Studio PID %s",
  async (pid) => {
    await expect(captureClient(pid, request)).rejects.toThrow(
      "Expected a managed Windows Studio PID",
    );
  },
);

it
  .runIf(process.platform === "win32")
  .each([
    { width: 15 },
    { height: 8 },
    { height: 4097 },
    { width: 2049, height: 2048 },
    { width: 123.9 },
    { marker: "1234" },
    { marker: "'".repeat(24) },
    { marker: "A".repeat(24) },
    { durationMs: 999 },
    { durationMs: 30_001 },
    { durationMs: 1000.5 },
  ])("rejects malformed or oversized captures %o", async (override) => {
  await expect(captureClient(process.pid, { ...request, ...override })).rejects.toThrow(
    "Invalid multiplayer capture request",
  );
});

it.runIf(process.platform === "win32")(
  "rejects a non-Studio parent even when other Studios are open",
  { timeout: 15_000 },
  async () => {
    await expect(captureClient(process.pid, request)).rejects.toThrow("Could not isolate");
  },
);
