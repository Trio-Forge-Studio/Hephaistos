import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { expect, it, vi } from "vitest";
import { withDevice } from "./Device.ts";
import type { Scenario } from "./Scenario.ts";
import { playtestTool } from "./Playtest.ts";

const scenario: Scenario = {
  format: 1,
  summary: "Check a counter.",
  step: [{ id: "count", timeout: 1, wait_for: [{ server: "true" }], expect: [] }],
};
const observed = { id: "device-id", width: 800, height: 600 };
const preset = { ...observed, name: "Built-in" };
const passed = {
  id: "@device",
  outcome: "passed",
  checks: [true],
  observed: [{ client: observed }],
  message: "",
} as const;
const step = { ...passed, id: "count" };
const session = () => ({
  run: vi
    .fn<(code: string) => Promise<{ output: string }>>()
    .mockResolvedValueOnce({ output: JSON.stringify(preset) })
    .mockResolvedValue({ output: "true" }),
  playResult: vi.fn(async (round: string) => ({
    round,
    status: "error" as const,
    code: "playtest-did-not-stop" as const,
    message: "cancelled",
  })),
});

it.each(["phone", "tablet"] as const)(
  "returns only the scenario steps plus the client-confirmed %s profile",
  async (device) => {
    const studio = session();
    const result = await Effect.runPromise(
      withDevice(studio, device, "round", scenario, (input) => {
        expect(input.step[0]?.wait_for[0]).toMatchObject({ equals: observed });
        expect(input.step.slice(1)).toEqual(scenario.step);
        return Effect.succeed({ steps: [passed, step] });
      }),
    );
    expect(result).toEqual({
      profile: { name: "Built-in", width: 800, height: 600 },
      deviceCheck: passed,
      report: { steps: [step] },
    });
    expect(studio.run).toHaveBeenCalledTimes(2);
    expect(studio.playResult).not.toHaveBeenCalled();
  },
);

it.each([
  "Device simulation already active",
  "No built-in tablet preset available",
  "Unsupported service",
])("leaves an unavailable simulation alone (%s)", async (message) => {
  const studio = session();
  studio.run.mockReset().mockRejectedValue(new Error(message));
  const failure = await Effect.runPromise(
    Effect.flip(
      withDevice(studio, "tablet", "round", scenario, () => Effect.die("unexpected replay")),
    ),
  );
  expect(failure.code).toBe("studio-tool-failed");
  expect(failure.message).toContain(message);
  expect(studio.run).toHaveBeenCalledOnce();
});

it.each([
  { ...observed, id: "other" },
  { ...observed, height: 450 },
])("refuses a mismatched client observation %j", async (client) => {
  const studio = session();
  const result = await Effect.runPromise(
    Effect.flip(
      withDevice(studio, "phone", "round", scenario, () =>
        Effect.succeed({
          steps: [{ ...passed, observed: [{ client }] }, step],
        }),
      ),
    ),
  );
  expect(result.message).toContain("did not confirm");
  expect(studio.run).toHaveBeenCalledTimes(2);
});

it("restores the simulator after a failed replay and preserves the reason", async () => {
  const studio = session();
  const error = { code: "playtest-did-not-start", message: "Studio rejected Play" } as const;
  expect(
    await Effect.runPromise(
      Effect.flip(withDevice(studio, "phone", "round", scenario, () => Effect.fail(error))),
    ),
  ).toEqual(error);
  expect(studio.run).toHaveBeenCalledTimes(2);
});

it("drains the interrupted Play round before resetting the simulator in Edit", async () => {
  const studio = session();
  studio.run.mockRejectedValueOnce(new Error("Studio is not in edit mode"));
  await Effect.runPromise(
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const fiber = yield* Effect.forkScoped(
        withDevice(studio, "phone", "round", scenario, () =>
          Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
        ),
      );
      yield* Deferred.await(started);
      yield* Fiber.interrupt(fiber);
    }).pipe(Effect.scoped),
  );
  expect(studio.playResult).toHaveBeenCalledExactlyOnceWith("round");
  expect(studio.run).toHaveBeenCalledTimes(3);
});

it("cannot pass after a failed reset", async () => {
  const studio = session();
  studio.run.mockResolvedValueOnce({ output: "false" });
  const result = await Effect.runPromise(
    Effect.flip(
      withDevice(studio, "phone", "round", scenario, () =>
        Effect.succeed({ steps: [passed, step] }),
      ),
    ),
  );
  expect(result.message).toContain("restore the default device");
});

it("keeps requested device identity on early inconclusive rounds", async () => {
  const tool = playtestTool("unused", () => Effect.die("Unexpected Studio launch"));
  const result = await Effect.runPromise(
    tool.run({ threadId: "owned", folder: "unused" }, { scenario: "../boot", device: "tablet" }),
  );
  expect(result.structuredContent).toMatchObject({
    device: "tablet",
    verdict: "INCONCLUSIVE",
    reasons: [{ code: "scenario-invalid" }],
  });
  expect(result.structuredContent.profile).toBeUndefined();
});

it("never substitutes the default profile for an invalid device", async () => {
  const tool = playtestTool("unused", () => Effect.die("Unexpected Studio launch"));
  const result = await Effect.runPromise(
    tool.run({ threadId: "owned", folder: "unused" }, { scenario: "boot", device: "console" }),
  );
  expect(result.structuredContent).toMatchObject({
    verdict: "INCONCLUSIVE",
    reasons: [{ code: "scenario-invalid", message: expect.stringContaining("phone or tablet") }],
  });
});
