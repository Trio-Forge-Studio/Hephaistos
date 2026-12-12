import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as Effect from "effect/Effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { playtestTool } from "./Playtest.ts";

const scripts = [
  { path: ["ServerScriptService", "main"] as const, className: "Script", sha256: "a".repeat(64) },
];
vi.mock("../mcp/Build.ts", () => ({ build: () => Effect.succeed({ isError: false }) }));
vi.mock("../toolchain/Toolchain.ts", () => ({ provision: () => Effect.succeed({ rojo: "rojo" }) }));
vi.mock("./Fingerprint.ts", async (original) => ({
  ...(await original<typeof import("./Fingerprint.ts")>()),
  fingerprint: async () => scripts,
}));

it.each(["disk", "server"] as const)(
  "discards a false expectation after a build change on the %s",
  async (where) => {
    const home = await mkdtemp(join(tmpdir(), "build-proof-"));
    onTestFinished(() => rm(home, { recursive: true, force: true, maxRetries: 3 }));
    const folder = resolve(import.meta.dirname, "../../../../packages/game-template/template");
    let playing = false;
    const tool = playtestTool(home, () =>
      Effect.succeed({
        run: () => Promise.reject(new Error("Unexpected device change")),
        buildStamp: async () => (playing && where === "disk" ? "second" : "first"),
        fingerprint: async () => ({ scripts }),
        play: async (round: string) => {
          playing = true;
          return { round, status: "running" as const };
        },
        playResult: async (round: string) => ({
          status: "done" as const,
          round,
          scripts: where === "server" ? [] : scripts,
          server: { marker: "server@" + round, entries: 1, errors: [] },
          client: { marker: "client@" + round, entries: 1, errors: [] },
          steps: [
            {
              id: "player-joins",
              outcome: "false" as const,
              checks: [false],
              observed: [{ server: false }],
              message: "No player",
            },
          ],
          arrangements: 0,
          images: [] as const,
        }),
      }),
    );
    const result = await Effect.runPromise(
      tool.run({ threadId: "owned", folder }, { scenario: "boot" }),
    );
    expect(result.structuredContent).toMatchObject({
      verdict: "INCONCLUSIVE",
      build: { unchanged: where !== "disk", serverMatches: where !== "server" },
      reasons: expect.arrayContaining([
        expect.objectContaining({ code: "expectation-false" }),
        expect.objectContaining({
          code: where === "disk" ? "build-changed-during-replay" : "place-not-current-build",
        }),
      ]),
    });
  },
);
