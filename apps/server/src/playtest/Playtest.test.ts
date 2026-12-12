import * as Effect from "effect/Effect";
import { expect, it } from "vitest";
import type { PlayReport } from "../studio/Companion.ts";
import { evidence, playtestTool } from "./Playtest.ts";
import type { Scenario } from "./Scenario.ts";
import { decide } from "./Verdict.ts";

const scenario: Scenario = {
  format: 1,
  summary: "Check a counter.",
  step: [
    {
      id: "count",
      timeout: 1,
      wait_for: [{ server: "true" }],
      expect: [{ server: "0", equals: 0 }],
    },
  ],
};
const passed = {
  id: "count",
  outcome: "passed",
  message: "",
  checks: [true, true],
  observed: [{ server: true }, { server: 0 }],
} as const;
const report: PlayReport = {
  status: "done",
  round: "current",
  scripts: [],
  images: [],
  arrangements: 0,
  steps: [passed],
  server: { marker: "server@current", entries: 1, errors: [] },
  client: { marker: "client@current", entries: 1, errors: [] },
};
const inspect = (changes: Partial<PlayReport>) =>
  evidence(scenario, "current", { ...report, ...changes });

it("rejects an invalid scenario before building or opening Studio", async () => {
  const tool = playtestTool("unused", () => Effect.die("Unexpected Studio launch"));
  const result = await Effect.runPromise(
    tool.run({ threadId: "test", folder: "unused" }, { scenario: "../boot" }),
  );
  expect(result.structuredContent).toMatchObject({
    verdict: "INCONCLUSIVE",
    reasons: [{ code: "scenario-invalid" }],
  });
});

it("requires both fresh console markers and a nonempty history from each peer", () => {
  expect(inspect({})).toEqual([]);
  for (const role of ["client", "server"] as const) {
    for (const change of [{ marker: role + "@old" }, { entries: 0 }])
      expect(inspect({ [role]: { ...report[role], ...change } })).toMatchObject([
        { code: "consoles-not-read" },
      ]);
    const errors = inspect({ [role]: { ...report[role], errors: ["script failed"] } });
    expect(errors).toEqual([{ code: "script-error", message: role + ": script failed" }]);
    expect(decide(errors)).toBe("FAIL");
  }
});

it("rejects skipped, misordered, extra and incompletely checked steps", () => {
  for (const steps of [
    [],
    [{ ...passed, id: "other" }],
    [passed, passed],
    [{ ...passed, checks: [true] }],
    [{ ...passed, observed: [] }],
    [{ ...passed, checks: [true, false] }],
  ]) {
    expect(decide(inspect({ steps }))).toBe("INCONCLUSIVE");
  }
});

it("distinguishes a false check from an expression that never returned", () => {
  const failed = inspect({
    steps: [{ ...passed, outcome: "false", checks: [true, false], message: "Wrong count" }],
  });
  expect(failed).toEqual([{ code: "expectation-false", step: "count", message: "Wrong count" }]);
  expect(decide(failed)).toBe("FAIL");
  const broken = inspect({
    steps: [{ ...passed, outcome: "error", checks: [], message: "Cannot evaluate" }],
  });
  expect(decide(broken)).toBe("INCONCLUSIVE");
});

it("requires a requested screenshot even when the checks pass", () => {
  const capture = {
    ...scenario,
    step: [{ ...scenario.step[0]!, screenshot: "boot" }],
  };
  expect(evidence(capture, "current", report)).toMatchObject([
    { code: "studio-tool-failed", step: "count" },
  ]);
  expect(
    evidence(capture, "current", {
      ...report,
      images: [{ name: "boot", width: 1, height: 1, data: "AAAAAA==", mimeType: "image/png" }],
    }),
  ).toEqual([]);
});

function multiplayer() {
  const duo: Scenario = {
    ...scenario,
    players: 2,
    step: [{ ...scenario.step[0]!, player: 2, screenshot: "both" }],
  };
  const first = { slot: 1, userId: -1, console: { ...report.client, marker: "client1@current" } };
  const second = { slot: 2, userId: -2, console: { ...report.client, marker: "client2@current" } };
  const images = ["p1-both", "p2-both"].map((name) => ({
    name,
    width: 1,
    height: 1,
    data: "AAAAAA==",
    mimeType: "image/png" as const,
  }));
  const proof = { ...report, client: first.console, clients: [first, second], images };
  return { duo, first, second, images, proof };
}

it("requires a fresh console and screenshot for each distinct player in slot order", () => {
  const { duo, first, second, images, proof } = multiplayer();
  expect(evidence(duo, "current", proof)).toEqual([]);
  for (const change of [
    { images: images.slice(1) },
    { images: images.slice(0, 1) },
    { client: report.client },
    { clients: [] },
    { clients: [first] },
    { clients: [second, first] },
    { clients: [first, { ...second, userId: -1 }] },
    { clients: [first, { ...second, console: { ...second.console, entries: 0 } }] },
    { clients: [first, { ...second, console: { ...second.console, marker: "client2@old" } }] },
  ])
    expect(decide(evidence(duo, "current", { ...proof, ...change }))).toBe("INCONCLUSIVE");

  const client = { ...first.console, errors: ["one"] };
  const errors = evidence(duo, "current", {
    ...proof,
    server: { ...report.server, errors: ["server"] },
    client,
    clients: [
      { ...first, console: client },
      { ...second, console: { ...second.console, errors: ["two"] } },
    ],
  });
  expect(errors.map((reason) => reason.message)).toEqual([
    "server: server",
    "client1: one",
    "client2: two",
  ]);
  expect(decide(errors)).toBe("FAIL");
});
