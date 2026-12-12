import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Tool, ToolResult, Workspace } from "../mcp/Gateway.ts";
import { problem } from "../threads/Conversation.ts";
import { Input, inspect, maxItems, maxNodes, parameters, resolveScope } from "./Inspect.ts";

const common = {
  path: Schema.NonEmptyString.check(Schema.isMaxLength(512)),
  parent: Schema.Int,
  className: Schema.NonEmptyString.check(Schema.isMaxLength(128)),
};
const vector = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]);
const rect = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite]);
const part = Schema.Struct({
  ...common,
  kind: Schema.Literal("part"),
  anchored: Schema.Boolean,
  size: vector,
  position: vector,
  rotation: vector,
  missingMesh: Schema.optionalKey(Schema.Boolean),
  block: Schema.optionalKey(Schema.Boolean),
  supported: Schema.optionalKey(Schema.Boolean),
});
const joint = Schema.Struct({
  ...common,
  kind: Schema.Literal("joint"),
  enabled: Schema.Boolean,
  missing0: Schema.Boolean,
  missing1: Schema.Boolean,
  same: Schema.Boolean,
});
const gui = Schema.Struct({
  ...common,
  kind: Schema.Literal("gui"),
  bounds: rect,
  screen: rect,
  clip: Schema.optionalKey(rect),
  button: Schema.Boolean,
  rotated: Schema.Boolean,
});
const report = Schema.Struct({
  visited: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxNodes })),
  truncated: Schema.Boolean,
  entries: Schema.Array(Schema.Union([part, joint, gui])).check(Schema.isMaxLength(maxItems)),
});
const timings = Schema.Struct({
  frames: Schema.NonEmptyArray(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))).check(
    Schema.isMaxLength(60),
  ),
  memoryMb: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
});
const response = Schema.fromJsonString(
  Schema.Union([
    report,
    timings,
    Schema.Struct({ issue: Schema.Literals(["missing-path", "ambiguous-path"]) }),
  ]),
);

type Rect = typeof rect.Type;
type Entry = (typeof report.Type.entries)[number];
const outside = ([x, y, w, h]: Rect, [left, top, width, height]: Rect) =>
  x < left || y < top || x + w > left + width || y + h > top + height;
const intersects = ([x, y, w, h]: Rect, [left, top, width, height]: Rect) =>
  x < left + width && y < top + height && x + w > left && y + h > top;
const top = ({ size, position }: typeof part.Type) => position[1] + size[1] / 2;
const footprint = ({ size, position }: typeof part.Type): Rect => [
  position[0] - size[0] / 2,
  position[2] - size[2] / 2,
  size[0],
  size[2],
];

function stats({ frames, memoryMb }: typeof timings.Type) {
  const values = frames.toSorted((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return {
    samples: frames.length,
    memoryMb,
    meanMs: frames.reduce((sum, n) => sum + n, 0) / frames.length,
    medianMs: (values[mid]! + values[Math.floor((values.length - 1) / 2)]!) / 2,
    worstMs: values[values.length - 1]!,
  };
}

function analyze(kind: Input["kind"], { entries, visited, truncated }: typeof report.Type) {
  let total = 0;
  let measured = 0;
  const findings: Schema.JsonObject[] = [];
  const note = (item: Entry, code: string, message: string, related?: Entry) => {
    total++;
    if (findings.length < 32)
      findings.push({
        code,
        path: item.path,
        className: item.className,
        message,
        ...(related ? { related: related.path } : {}),
      });
  };
  const blocks: (typeof part.Type)[] = [];
  const buttons: (typeof gui.Type)[] = [];
  for (const item of entries) {
    if (item.kind === "part") {
      if (!item.anchored)
        note(item, "unanchored", "Part can move unless its assembly is constrained.");
      if (item.missingMesh) note(item, "missing-mesh", "MeshPart has no mesh ID.");
      if (kind === "map" && item.block) {
        if (item.supported === false)
          note(
            item,
            "unsupported-center",
            "No surface within 0.05 studs below the center of this block.",
          );
        for (const other of blocks) {
          if (
            Math.abs(top(item) - top(other)) <= 0.001 &&
            intersects(footprint(item), footprint(other))
          ) {
            note(item, "coplanar-tops", "Level top faces overlap.", other);
          }
        }
        blocks.push(item);
      }
    } else if (item.kind === "joint") {
      if (item.missing0 || item.missing1)
        note(
          item,
          "missing-endpoint",
          "Missing " +
            [item.missing0 ? "Part0" : "", item.missing1 ? "Part1" : ""]
              .filter(Boolean)
              .join(" and ") +
            ".",
        );
      if (item.same) note(item, "self-joint", "Both endpoints reference the same part.");
      if (!item.enabled) note(item, "disabled-joint", "Joint is disabled.");
    } else {
      if (item.rotated || item.screen[2] <= 0 || item.screen[3] <= 0) continue;
      measured++;
      if (item.bounds[2] <= 0 || item.bounds[3] <= 0) {
        note(item, "empty-bounds", "No visible area in the edit layout.");
        continue;
      }
      if (outside(item.bounds, item.screen))
        note(item, "off-screen", "Bounds extend beyond the screen.");
      if (item.clip && outside(item.bounds, item.clip))
        note(item, "clipped", "Bounds extend beyond the clipping parent.");
      if (item.button) {
        for (const other of buttons) {
          if (other.parent === item.parent && intersects(item.bounds, other.bounds))
            note(item, "button-overlap", "Sibling buttons overlap.", other);
        }
        buttons.push(item);
      }
    }
  }
  return {
    visited,
    subjects: entries.length,
    truncated,
    findings,
    omitted: total - findings.length,
    ...(kind === "map" ? { axisAlignedBlocks: blocks.length } : {}),
    ...(kind === "ui" ? { measured, skipped: entries.length - measured } : {}),
    ...(kind === "asset"
      ? { parts: entries.slice(0, 16), omittedParts: Math.max(entries.length - 16, 0) }
      : {}),
  };
}

type Session = { run: (code: string) => Promise<{ output: string }> };
type Acquire = (workspace: Workspace) => Effect.Effect<Session, Error>;
const failed = (message: string): ToolResult => ({ isError: true, structuredContent: { message } });

export const auditTool = (acquire: Acquire): Tool => ({
  name: "studio_audit",
  description:
    "Inspect the paired Edit place without changing it. Choose map (anchoring, center support and coplanar tops on axis-aligned blocks), rig (joint endpoints), asset (part size, anchor and pose), ui (visible ScreenGui layout) or performance (Edit heartbeat and memory, no path). An optional path names child segments from game, default Workspace or StarterGui for UI. Narrow the path for truncated scans. Findings are review hints.",
  parameters,
  run: (workspace, args) =>
    Effect.gen(function* () {
      const input = yield* Schema.decodeUnknownEffect(Input)(args);
      const { kind } = input;
      const path = resolveScope(input);
      if (!path)
        return failed(
          "Use a game content path. Map requires Workspace. Performance takes no path.",
        );
      const session = yield* acquire(workspace);
      const source = inspect(kind, path);
      const { output } = yield* Effect.tryPromise({
        try: () => session.run(source),
        catch: (cause) =>
          problem(cause instanceof Error ? cause.message : "Studio audit unavailable."),
      });
      const result = yield* Schema.decodeEffect(response)(output).pipe(
        Effect.orElseSucceed(() => null),
      );
      if (!result)
        return failed(
          "Could not read the Studio audit. Check the companion is ready in Edit mode.",
        );
      if ("issue" in result)
        return failed(
          result.issue === "missing-path"
            ? "Audit path not found."
            : "More than one child has the requested name.",
        );
      const scope = { mode: "edit", kind, path };
      if (kind === "performance")
        return "frames" in result
          ? { structuredContent: { ...scope, ...stats(result) } }
          : failed("Studio did not return frame samples.");
      const expected = kind === "rig" ? "joint" : kind === "ui" ? "gui" : "part";
      if (!("entries" in result) || result.entries.some((item) => item.kind !== expected))
        return failed("Studio returned an invalid audit result.");
      return { structuredContent: { ...scope, ...analyze(kind, result) } };
    }),
});
