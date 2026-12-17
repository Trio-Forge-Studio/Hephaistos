import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Alchemist from "alchemy/Alchemist";
import { Effect } from "effect";
import { expect, test, vi } from "vitest";
import { preview } from "./alchemy.run.ts";
import { deploy } from "./scripts/deploy.ts";

test("the stack rejects unknown stages and a personal deployment serves health locally", async ({
  onTestFinished,
}) => {
  const dir = await mkdtemp(join(tmpdir(), "cloud-plan-"));
  const file = join(dir, "output");
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  vi.stubEnv("GITHUB_OUTPUT", file);
  vi.stubEnv("BASE_URL", "http://localhost");
  vi.stubEnv("SITE_URL", "http://localhost:5173");
  vi.stubEnv("EMAIL_FROM", "local@example.com");
  vi.stubEnv("EMAIL_PROVIDER", "resend");
  vi.stubEnv("BETTER_AUTH_SECRET", crypto.randomUUID());
  vi.stubEnv("RESEND_API_KEY", "local");
  vi.stubEnv("AXIOM_TRACES_URL", undefined);
  vi.stubEnv("ALCHEMY_STAGE", undefined);
  await Effect.runPromise(
    Effect.gen(function* () {
      expect(String(yield* Effect.flip(deploy("plan")))).toContain("ALCHEMY_STAGE");
      vi.stubEnv("ALCHEMY_STAGE", "live_user");
      const refused = yield* Effect.flip(deploy("plan"));
      expect(String(refused)).toContain("ALCHEMY_STAGE");
      vi.stubEnv("ALCHEMY_STAGE", "dev_" + crypto.randomUUID());
      for (const key of [
        "BASE_URL",
        "SITE_URL",
        "EMAIL_FROM",
        "BETTER_AUTH_SECRET",
        "EMAIL_PROVIDER",
        "RESEND_API_KEY",
      ]) {
        const value = process.env[key];
        vi.stubEnv(key, "");
        expect(yield* Effect.flip(deploy("plan"))).toMatchObject({ _tag: "ConfigError" });
        vi.stubEnv(key, value);
      }
      vi.stubEnv("EMAIL_PROVIDER", "smtp");
      expect(yield* Effect.flip(deploy("plan"))).toMatchObject({ _tag: "ConfigError" });
      vi.stubEnv("EMAIL_PROVIDER", "cloudflare");
      vi.stubEnv("RESEND_API_KEY", "");
      expect(yield* deploy("plan")).toMatchObject({ changed: true, applied: false });
      const result = yield* deploy("apply");
      expect(result.applied).toBe(true);
      const url = new URL("/v1/health", result.url);
      expect(["localhost", "127.0.0.1"]).toContain(url.hostname);
      const response = yield* Effect.promise(() =>
        fetch(url, { signal: AbortSignal.timeout(10000) }),
      );
      expect(response.status).toBe(200);
      expect(yield* Effect.promise(() => response.json())).toEqual({ status: "ok" });
    }).pipe(Effect.provide(Alchemist.layer()), Effect.scoped),
  );
  expect(await readFile(file, "utf8")).toBe("changed=true\nchanged=true\n");
}, 90000);

test("only pr-<number> names a pull request preview", () => {
  expect(["pr-1", "pr-206"].every(preview)).toBe(true);
  expect(["pr-0", "pr-", "pr-1a", "pr-01", "staging", "prod", "dev_pr-1"].some(preview)).toBe(
    false,
  );
});
