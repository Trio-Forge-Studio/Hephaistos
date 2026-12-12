import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { build } from "../mcp/Build.ts";
import type { Tool, ToolResult, Workspace } from "../mcp/Gateway.ts";
import type { PlayReport } from "../studio/Companion.ts";
import { encodePng } from "../studio/Screenshot.ts";
import type { createStudio } from "../studio/Studio.ts";
import { provision } from "../toolchain/Toolchain.ts";
import { fingerprint, mismatches, type ScriptHash } from "./Fingerprint.ts";
import { readScenario, type Scenario } from "./Scenario.ts";
import { decide, type Reason } from "./Verdict.ts";

type Session = Pick<
  Awaited<ReturnType<typeof createStudio>>,
  "fingerprint" | "play" | "playResult" | "buildStamp"
>;

const issue =
  (code: Reason["code"]) =>
  (cause: unknown): Reason => ({
    code,
    message: cause instanceof Error ? cause.message : String(cause),
  });

const io = <A>(code: Reason["code"], run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: issue(code) });

function compare(
  expected: readonly ScriptHash[],
  actual: readonly ScriptHash[],
  stage: "edit" | "server" | "disk",
): Reason[] {
  const differences = mismatches(expected, actual, stage === "server");
  return differences.length
    ? [
        {
          code: stage === "disk" ? "build-changed-during-replay" : "place-not-current-build",
          message: stage + ": " + differences.slice(0, 3).join(" "),
        },
      ]
    : [];
}

type Captured = { name: string } & NonNullable<Awaited<ReturnType<typeof encodePng>>>;
type Replay = Omit<PlayReport, "images"> & { images: readonly Captured[] };
export function evidence(scenario: Scenario, round: string, report: Replay): Reason[] {
  const reasons: Reason[] = [];
  for (const role of ["server", "client"] as const) {
    const log = report[role];
    if (log.marker !== role + "@" + round || !log.entries)
      reasons.push({
        code: "consoles-not-read",
        message: log.problem ?? "Missing " + role + " console marker.",
      });
    for (const message of log.errors)
      reasons.push({ code: "script-error", message: role + ": " + message });
  }
  for (const [index, step] of scenario.step.entries()) {
    const result = report.steps[index];
    if (result?.id !== step.id) {
      reasons.push({
        code: "step-did-not-finish",
        step: step.id,
        message: "Missing or out-of-order step.",
      });
      break;
    }
    if (result.outcome === "capture-error") {
      reasons.push({ code: "studio-tool-failed", step: step.id, message: result.message });
      break;
    }
    if (result.outcome !== "passed") {
      reasons.push({
        code: result.outcome === "false" ? "expectation-false" : "step-did-not-finish",
        step: step.id,
        message: result.message,
      });
      break;
    }
    if (
      result.checks.length !== step.wait_for.length + step.expect.length ||
      result.observed.length !== result.checks.length ||
      result.checks.includes(false)
    )
      reasons.push({
        code: "step-did-not-finish",
        step: step.id,
        message: "Incomplete or contradictory check results.",
      });
    if (step.screenshot && !report.images.some((image) => image.name === step.screenshot))
      reasons.push({
        code: "studio-tool-failed",
        step: step.id,
        message: report.captureError ?? "Missing Play capture.",
      });
  }
  if (report.steps.length > scenario.step.length)
    reasons.push({ code: "studio-tool-failed", message: "Unexpected steps in Play report." });
  if (
    !reasons.length &&
    report.arrangements !== scenario.step.filter((step) => step.arrange).length
  )
    reasons.push({ code: "step-did-not-finish", message: "Incorrect number of arrangements." });
  return reasons;
}

const replay = Effect.fn("Playtest.replay")(function* (
  session: Session,
  round: string,
  scenario: Scenario,
  services: string[],
) {
  yield* io("playtest-did-not-start", () => session.play(round, scenario, services));
  const deadline =
    Date.now() + 45_000 + scenario.step.reduce((ms, step) => ms + step.timeout * 2000, 0);
  const images: Captured[] = [];
  const names = scenario.step.flatMap((step) => (step.screenshot ? [step.screenshot] : []));
  while (Date.now() < deadline) {
    yield* Effect.sleep("250 millis");
    const report = yield* io("studio-tool-failed", () => session.playResult(round));
    if (report.status === "image") {
      if (report.image.name !== names[images.length])
        return yield* Effect.fail({
          code: "studio-tool-failed",
          message: "Unexpected Play capture.",
        } satisfies Reason);
      const png = yield* io("studio-tool-failed", () => encodePng(report.image));
      if (!png)
        return yield* Effect.fail({
          code: "studio-tool-failed",
          message: "Invalid Play capture.",
        } satisfies Reason);
      images.push({ name: report.image.name, ...png });
    }
    if (report.status === "done") return { ...report, images };
    if (report.status === "error")
      return yield* Effect.fail({ code: report.code, message: report.message } satisfies Reason);
  }
  return yield* Effect.fail({
    code: "playtest-did-not-stop",
    message: "Studio did not return to edit mode.",
  } satisfies Reason);
});

export function playtestTool(
  home: string,
  acquire: (
    workspace: Workspace,
    compiled: Effect.Success<ReturnType<typeof build>>,
  ) => Effect.Effect<Session, Error>,
): Tool {
  return {
    name: "playtest",
    description:
      "Run a scenario in this thread's Studio. Give a name such as boot or loop for a file in scenarios/. Returns PASS, FAIL or INCONCLUSIVE with build, console, step and screenshot evidence.",
    parameters: { scenario: Schema.NonEmptyString },
    run: (workspace, args) => {
      const scenarioName = String(args.scenario);
      const round = randomUUID();
      const incomplete = (reason: Reason): ToolResult => ({
        structuredContent: {
          scenario: scenarioName,
          round,
          verdict: "INCONCLUSIVE",
          reasons: [reason],
        },
      });
      return Effect.gen(function* () {
        const scenario = yield* io("scenario-invalid", () =>
          readScenario(workspace.folder, scenarioName),
        );
        const compiled = yield* build(home, workspace.folder).pipe(
          Effect.mapError(issue("build-has-errors")),
        );
        if (compiled.isError)
          return incomplete({
            code: "build-has-errors",
            message: "Fix the build errors before playing.",
          });
        const session = yield* acquire(workspace, compiled).pipe(
          Effect.mapError(issue("session-failed")),
        );
        const { rojo } = yield* provision(home).pipe(Effect.mapError(issue("build-has-errors")));
        const snapshot = () => fingerprint(workspace.folder, rojo);
        const startedAt = yield* io("build-has-errors", session.buildStamp);
        const before = yield* io("build-has-errors", snapshot);
        const services = [...new Set(before.map((script) => script.path[0]!))];
        const edit = yield* io("tools-not-connected", () => session.fingerprint(services));
        const [stale] = compare(before, edit.scripts, "edit");
        if (stale) return incomplete(stale);
        const report = yield* replay(session, round, scenario, services);
        const after = yield* io("build-changed-during-replay", snapshot);
        const finishedBuild = yield* io("build-changed-during-replay", session.buildStamp);
        const reasons = [
          ...compare(before, report.scripts, "server"),
          ...compare(before, after, "disk"),
          ...evidence(scenario, round, report),
        ];
        if (finishedBuild !== startedAt)
          reasons.push({
            code: "build-changed-during-replay",
            message: "Forge started another build during Play.",
          });
        const { images } = report;
        const folder = join(home, "playtests", round);
        const result = {
          scenario: scenarioName,
          round,
          verdict: decide(reasons),
          reasons,
          build: {
            startedAt,
            lastBuildStartedAt: finishedBuild,
            scripts: before.length,
            sha256: createHash("sha256").update(JSON.stringify(before)).digest("hex"),
            editMatches: true,
            serverMatches: !reasons.some((r) => r.code === "place-not-current-build"),
            unchanged: !reasons.some((r) => r.code === "build-changed-during-replay"),
          },
          steps: report.steps,
          server: report.server,
          client: report.client,
          arrangements: report.arrangements,
          screenshots: images.map(({ name, width, height }) => ({ name, width, height })),
        };
        yield* io("studio-tool-failed", async () => {
          await mkdir(folder, { recursive: true });
          await Promise.all(
            images.map((image) =>
              writeFile(join(folder, image.name + ".png"), Buffer.from(image.data, "base64"), {
                flag: "wx",
              }),
            ),
          );
          await writeFile(
            join(folder, "report.json"),
            JSON.stringify(
              {
                ...result,
                threadId: workspace.threadId,
                scenarioInput: scenario,
                scripts: { before, edit: edit.scripts, server: report.scripts, after },
              },
              null,
              2,
            ) + "\n",
            { flag: "wx" },
          );
        });
        return {
          structuredContent: result,
          images,
        } satisfies ToolResult;
      }).pipe(Effect.catch((reason) => Effect.succeed(incomplete(reason))));
    },
  };
}
