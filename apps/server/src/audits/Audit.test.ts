import * as Effect from "effect/Effect";
import { expect, it, vi } from "vitest";
import { make } from "../mcp/Gateway.ts";
import { auditTool } from "./Audit.ts";

const workspace = { folder: "fixture", threadId: "first" };
const part = {
  kind: "part",
  parent: 1,
  path: "Workspace.A",
  className: "Part",
  block: true,
  anchored: true,
  supported: true,
  size: [4, 2, 4],
  position: [0, 1, 0],
  rotation: [0, 0, 0],
};
const unit = (value: unknown) => {
  const run = vi.fn(async (_code: string) => ({ output: JSON.stringify(value) }));
  const acquire = vi.fn(() => Effect.succeed({ run }));
  const tool = auditTool(acquire);
  return {
    run,
    acquire,
    call: (kind: string, path?: string[]) =>
      Effect.runPromise(tool.run(workspace, { kind, ...(path ? { path } : {}) })),
  };
};
const scan = (kind: string, entries: unknown[]) =>
  unit({ entries, visited: entries.length + 1, truncated: false }).call(kind);

it("distinguishes overlapping top faces from contact and reports unanchored, unsupported parts", async () => {
  const { structuredContent: data } = await scan("map", [
    part,
    { ...part, path: "Workspace.B", position: [1, 1, 1], anchored: false, supported: false },
    { ...part, path: "Workspace.C", position: [-4, 1, 0] },
    { ...part, path: "Workspace.D", position: [0, 5, 0] },
    { ...part, path: "Workspace.E", block: false },
  ]);
  expect(data).toMatchObject({
    kind: "map",
    mode: "edit",
    path: ["Workspace"],
    axisAlignedBlocks: 4,
    subjects: 5,
    findings: [
      { code: "unanchored" },
      { code: "unsupported-center" },
      { code: "coplanar-tops", path: "Workspace.B", related: "Workspace.A" },
    ],
  });
});

it("reports malformed and disabled joints with precise endpoints", async () => {
  const joint = {
    kind: "joint",
    parent: 2,
    path: "Workspace.Body.Hip",
    className: "Motor6D",
    enabled: true,
    missing0: false,
    missing1: false,
    same: false,
  };
  const { structuredContent: data } = await scan("rig", [
    joint,
    { ...joint, missing1: true },
    { ...joint, enabled: false, same: true },
  ]);
  expect(data.findings).toMatchObject([
    { code: "missing-endpoint", message: "Missing Part1." },
    { code: "self-joint" },
    { code: "disabled-joint" },
  ]);
});

it("separates truncated scans from capped asset details and findings", async () => {
  const entries = Array.from({ length: 40 }, () => ({ ...part, missingMesh: true }));
  const { structuredContent: data } = await unit({ entries, visited: 4096, truncated: true }).call(
    "asset",
    ["ReplicatedStorage", "Models"],
  );
  expect(data).toMatchObject({ omitted: 8, subjects: 40, omittedParts: 24, truncated: true });
  expect(data.findings).toHaveLength(32);
  expect(data.parts).toHaveLength(16);
  expect(data.parts).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        position: part.position,
        size: part.size,
        rotation: part.rotation,
        anchored: true,
      }),
    ]),
  );
});

it("flags clipped, off-screen and overlapping sibling buttons and skips unavailable geometry", async () => {
  const gui = {
    kind: "gui",
    parent: 2,
    path: "StarterGui.HUD.Buy",
    className: "TextButton",
    button: true,
    rotated: false,
    screen: [0, 0, 800, 400],
    bounds: [0, 0, 100, 30],
  };
  const { structuredContent: data } = await scan("ui", [
    gui,
    { ...gui, parent: 3 },
    { ...gui, bounds: [-30, 0, 100, 30], clip: [0, 0, 80, 40] },
    { ...gui, bounds: [100, 0, 100, 30] },
    { ...gui, rotated: true },
    { ...gui, screen: [0, 0, 0, 0] },
  ]);
  expect(data).toMatchObject({
    path: ["StarterGui"],
    measured: 4,
    skipped: 2,
    findings: [{ code: "off-screen" }, { code: "clipped" }, { code: "button-overlap" }],
  });
});

it.each([
  [10, 14, 18, 42],
  [10, 16, 42],
])("summarizes Edit heartbeat intervals in milliseconds", async (...frames) => {
  const { structuredContent: data } = await unit({ frames, memoryMb: 930 }).call("performance");
  expect(data).toEqual({
    mode: "edit",
    kind: "performance",
    path: [],
    memoryMb: 930,
    samples: frames.length,
    meanMs: frames.reduce((a, b) => a + b) / frames.length,
    medianMs: 16,
    worstMs: 42,
  });
});

it("rejects private or mismatched scopes before acquiring a Studio", async () => {
  const { call, acquire } = unit({});
  expect((await call("map", ["ServerStorage"])).isError).toBe(true);
  expect((await call("ui", ["CoreGui"])).isError).toBe(true);
  expect((await call("performance", ["Workspace"])).isError).toBe(true);
  await expect(call("map", [])).rejects.toThrow();
  await expect(call("asset", ["Workspace", "x".repeat(129)])).rejects.toThrow();
  expect(acquire).not.toHaveBeenCalled();
});

it("does not turn a missing, ambiguous or invalid Studio result into a clean audit", async () => {
  const errors = await Promise.all(
    [
      { issue: "missing-path" },
      { issue: "ambiguous-path" },
      {},
      { frames: [], memoryMb: 0 },
      { visited: 1, truncated: false, entries: [part] },
    ].map((value) => unit(value).call("rig")),
  );
  expect(errors.every((error) => error.isError)).toBe(true);
});

it("uses the credential's Studio and refuses review credentials or code arguments through MCP", async () => {
  const seen: string[] = [];
  const path = ["Workspace", 'A "quoted" path ) do workspace:ClearAllChildren() end --\n雪'];
  const tool = auditTool(({ threadId }) => {
    seen.push(threadId);
    return Effect.succeed({
      run: async (code) => {
        const encoded = code.match(/:JSONDecode\((.*)\) do/)?.[1];
        expect.assert(encoded);
        expect(JSON.parse(JSON.parse(encoded))).toEqual(path);
        return { output: JSON.stringify({ entries: [], visited: 1, truncated: false }) };
      },
    });
  });
  await Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(make("fixture", [tool]), (gateway) =>
        Effect.promise(async () => {
          const post = async (review: boolean, args: object) => {
            const { url, token } = gateway.issue({ ...workspace, review });
            return (
              await fetch(url, {
                method: "POST",
                headers: { authorization: "Bearer " + token, "Content-Type": "application/json" },
                body: JSON.stringify({
                  jsonrpc: "2.0",
                  id: 1,
                  method: "tools/call",
                  params: { name: "studio_audit", arguments: args },
                }),
              })
            ).json();
          };
          const args = { kind: "map", path };
          expect(await post(true, args)).toMatchObject({ error: { code: -32602 } });
          expect(await post(false, { ...args, threadId: "other" })).toMatchObject({
            error: { code: -32602 },
          });
          expect(await post(false, { ...args, code: "return true" })).toMatchObject({
            error: { code: -32602 },
          });
          expect(await post(false, args)).toMatchObject({
            result: { isError: false, structuredContent: { kind: "map", path, findings: [] } },
          });
          expect(seen).toEqual(["first"]);
        }),
      ),
    ),
  );
});
