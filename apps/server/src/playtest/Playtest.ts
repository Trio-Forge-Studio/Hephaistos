import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { build } from "../mcp/Build.ts";
import type { Tool, Workspace } from "../mcp/Gateway.ts";
import type { PlayReport } from "../studio/Companion.ts";
import { captureClient } from "../studio/ClientWindows.ts";
import { encodePng } from "../studio/Screenshot.ts";
import type { createStudio } from "../studio/Studio.ts";
import { provision } from "../toolchain/Toolchain.ts";
import { Device, withDevice } from "./Device.ts";
import { archive, reviewCommit } from "./Evidence.ts";
import { encodeFilm } from "./Film.ts";
import { fingerprint, mismatches, type ScriptHash } from "./Fingerprint.ts";
import { isSlug, readScenario, type Scenario } from "./Scenario.ts";
import { decide, type Reason } from "./Verdict.ts";

type Session = Pick<
  Awaited<ReturnType<typeof createStudio>>,
  "fingerprint" | "play" | "playResult" | "buildStamp" | "run"
> & { exited?: () => boolean; studio?: { pid: number } };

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
function captureNames(scenario: Scenario, name?: string) {
  if (!name) return [];
  return scenario.players === 2 ? ["p1-" + name, "p2-" + name] : [name];
}

export function evidence(scenario: Scenario, round: string, report: Replay): Reason[] {
  const reasons: Reason[] = [];
  const checkConsole = (role: string, log: PlayReport["client"]) => {
    if (log.marker !== role + "@" + round || !log.entries)
      reasons.push({
        code: "consoles-not-read",
        message: log.problem ?? "Missing " + role + " console marker.",
      });
    for (const message of log.errors)
      reasons.push({ code: "script-error", message: role + ": " + message });
  };
  checkConsole("server", report.server);
  if (scenario.players === 2) {
    const clients = report.clients ?? [];
    if (
      clients.length !== 2 ||
      clients[0]?.slot !== 1 ||
      clients[1]?.slot !== 2 ||
      clients[0].userId === clients[1].userId ||
      !isDeepStrictEqual(report.client, clients[0].console)
    )
      reasons.push({
        code: "consoles-not-read",
        message: "Expected two distinct players with matching console identities.",
      });
    for (const [index, client] of clients.entries())
      checkConsole("client" + (index + 1), client.console);
    if (!isDeepStrictEqual(report.client, clients[0]?.console))
      checkConsole("client1", report.client);
  } else checkConsole("client", report.client);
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
    for (const name of captureNames(scenario, step.screenshot))
      if (!report.images.some((image) => image.name === name))
        reasons.push({
          code: "studio-tool-failed",
          step: step.id,
          message: report.captureError ?? "Missing Play capture " + name + ".",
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

const drain = Effect.fn("Playtest.drain")(function* (
  session: Session,
  round: string,
  deadline: number,
) {
  while (Date.now() < deadline && !session.exited?.()) {
    const report = yield* io("studio-tool-failed", () => session.playResult(round));
    if (report.status === "done" || report.status === "error") return;
    if (report.status === "running") yield* Effect.sleep("250 millis");
  }
});

const captureFailure = (message: string) =>
  Effect.fail({ code: "studio-tool-failed", message } satisfies Reason);

const replay = Effect.fn("Playtest.replay")(function* (
  session: Session,
  round: string,
  scenario: Scenario,
  services: string[],
) {
  const film = scenario.step.find((step) => step.film)?.film;
  const durationMs = film ? Math.round(film.seconds * 1000) : 0;
  let deadline =
    Date.now() +
    (scenario.players === 2 ? 75_000 : 45_000) +
    scenario.step.reduce((ms, step) => ms + step.timeout * 2000, 0);
  const images: Captured[] = [];
  const frames: { data: string; atMs: number }[] = [];
  let bytes = 0;
  let finished = false;
  const names = scenario.step.flatMap((step) => captureNames(scenario, step.screenshot));
  const targets = scenario.step.flatMap<{ name: string } | { player: 1 | 2 }>((step) =>
    step.film
      ? [{ player: step.player ?? 1 }]
      : captureNames(scenario, step.screenshot).map((name) => ({ name })),
  );
  const windows: NonNullable<PlayReport["windows"]>[number][] = [];
  let ack: string | undefined;
  const poll = Effect.gen(function* () {
    while (Date.now() < deadline) {
      const report = yield* io("studio-tool-failed", () => session.playResult(round, ack));
      ack = undefined;
      finished = report.status === "done" || report.status === "error";
      if (report.status === "running") yield* Effect.sleep("250 millis");
      if (report.status === "window") {
        const target = targets[windows.length];
        const pid = session.studio?.pid;
        if (
          scenario.players !== 2 ||
          !pid ||
          !target ||
          report.durationMs !== ("player" in target ? durationMs : 0) ||
          windows.some((window) => window.marker === report.marker)
        )
          return yield* captureFailure("Unexpected multiplayer capture request.");
        const take = yield* io("studio-tool-failed", () => captureClient(pid, report));
        if ("player" in target) {
          if (
            take.length < 2 ||
            take.length > 150 ||
            take.some(
              ({ atMs }, i) =>
                !Number.isInteger(atMs) ||
                atMs >= durationMs ||
                (i === 0 ? atMs !== 0 : atMs <= take[i - 1]!.atMs),
            )
          )
            return yield* captureFailure("Unexpected Play frame or timestamp.");
          frames.push(...take);
        } else {
          if (take.length !== 1 || take[0]?.atMs !== 0)
            return yield* captureFailure("Missing multiplayer screenshot.");
          images.push({
            name: target.name,
            width: report.width,
            height: report.height - 8,
            mimeType: "image/png",
            data: take[0].data,
          });
        }
        windows.push({ marker: report.marker, ...target });
        ack = report.marker;
      }
      if (scenario.players === 2 && (report.status === "image" || report.status === "frame"))
        return yield* captureFailure("Unverified multiplayer capture.");
      if (report.status === "frame") {
        if (
          !film ||
          frames.length >= 180 ||
          report.atMs >= durationMs ||
          (frames.length === 0 ? report.atMs !== 0 : report.atMs <= frames.at(-1)!.atMs)
        )
          return yield* Effect.fail({
            code: "studio-tool-failed",
            message: "Unexpected Play frame or timestamp.",
          } satisfies Reason);
        if (!frames.length) deadline += 300_000;
        const png = yield* io("studio-tool-failed", () => encodePng(report.image));
        if (!png || bytes + png.data.length > 256 * 1024 * 1024)
          return yield* Effect.fail({
            code: "studio-tool-failed",
            message: "Invalid Play frame or film exceeds 256 MiB.",
          } satisfies Reason);
        bytes += png.data.length;
        frames.push({ data: png.data, atMs: report.atMs });
      }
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
      if (report.status === "done") {
        if (!isDeepStrictEqual(report.windows ?? [], windows))
          return yield* captureFailure(
            "Multiplayer capture does not match the confirmed player and step.",
          );
        return { ...report, images, frames };
      }
      if (report.status === "error")
        return yield* Effect.fail({ code: report.code, message: report.message } satisfies Reason);
    }
    return yield* Effect.fail({
      code: "playtest-did-not-stop",
      message: "Studio did not return to edit mode.",
    } satisfies Reason);
  });
  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      yield* io("playtest-did-not-start", () => session.play(round, scenario, services));
      return yield* restore(poll).pipe(
        Effect.ensuring(
          Effect.suspend(() =>
            !finished && (scenario.players === 2 || film)
              ? drain(session, round, deadline).pipe(Effect.ignore)
              : Effect.void,
          ),
        ),
      );
    }),
  );
});

export function playtestTool<S extends Session>(
  home: string,
  acquire: (
    workspace: Workspace,
    compiled: Effect.Success<ReturnType<typeof build>>,
  ) => Effect.Effect<S, Error>,
  authorizeMultiplayer?: (session: S) => Effect.Effect<Effect.Effect<void>, Error>,
): Tool {
  return {
    name: "playtest",
    description:
      "Run a scenario from scenarios/ in this thread's Studio. Use [settings] players = 2 for multiplayer, or device for a single-player phone or tablet preset. Returns PASS, FAIL or INCONCLUSIVE with build, console, step, screenshot and film evidence.",
    parameters: { scenario: Schema.NonEmptyString, device: Schema.optionalKey(Device) },
    run: (workspace, args) => {
      const scenarioName = String(args.scenario);
      const device = Schema.is(Device)(args.device) ? args.device : undefined;
      const target: { device?: Device; players?: 2 } = device ? { device } : {};
      const round = randomUUID();
      const incomplete = (reason: Reason) => ({
        structuredContent: {
          scenario: scenarioName,
          ...target,
          round,
          verdict: "INCONCLUSIVE" as const,
          reasons: [reason],
        },
      });
      if (args.device !== undefined && !device)
        return Effect.succeed(
          incomplete({
            code: "scenario-invalid",
            message: "Select phone or tablet, or omit device.",
          }),
        );
      const run = Effect.gen(function* () {
        const scenario = yield* io("scenario-invalid", () =>
          readScenario(workspace.folder, scenarioName),
        );
        if (scenario.players === 2) {
          target.players = 2;
          if (device)
            return incomplete({
              code: "scenario-invalid",
              message: "Device presets require a single player.",
            });
          if (!authorizeMultiplayer)
            return incomplete({ code: "queue-failed", message: "Two-player Play is unavailable." });
        }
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
        const play = (input: Scenario) => {
          const attempt = replay(session, round, input, services);
          return input.players === 2 && authorizeMultiplayer
            ? Effect.acquireUseRelease(
                authorizeMultiplayer(session).pipe(Effect.mapError(issue("queue-failed"))),
                () => attempt,
                (release) => release,
              )
            : attempt;
        };
        const { report, profile, deviceCheck } = device
          ? yield* withDevice(session, device, round, scenario, play)
          : { report: yield* play(scenario), profile: undefined, deviceCheck: undefined };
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
        const step = scenario.step.find((item) => item.film);
        let film;
        if (
          step?.film &&
          report.steps.some((item) => item.id === step.id && item.outcome === "passed")
        ) {
          const durationMs = Math.round(step.film.seconds * 1000);
          if (
            report.filmDurationMs !== durationMs ||
            report.frames.length < 2 ||
            (scenario.players !== 2 && report.filmFrameCount !== report.frames.length)
          )
            reasons.push({
              code: "studio-tool-failed",
              step: step.id,
              message: "Missing Play frames or incorrect film duration.",
            });
          else {
            const encoded = yield* io("studio-tool-failed", () =>
              encodeFilm(home, round, report.frames, durationMs),
            ).pipe(Effect.result);
            if (Result.isFailure(encoded)) reasons.push({ ...encoded.failure, step: step.id });
            else film = { ...encoded.success, player: step.player ?? 1 };
          }
        }
        const result = {
          scenario: scenarioName,
          ...target,
          ...(profile ? { profile } : {}),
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
          ...(scenario.players === 2 ? { clients: report.clients ?? [] } : {}),
          ...(film ? { film } : {}),
          arrangements: report.arrangements,
          screenshots: images.map(({ name, width, height }) => ({ name, width, height })),
        };
        return {
          structuredContent: result,
          images,
          proof: {
            ...(deviceCheck ? { deviceCheck } : {}),
            scenarioInput: scenario,
            scripts: { before, edit: edit.scripts, server: report.scripts, after },
          },
        };
      }).pipe(Effect.catch((reason) => Effect.succeed(incomplete(reason))));
      return Effect.gen(function* () {
        const start = yield* reviewCommit(workspace);
        const result = yield* run;
        if (!isSlug(scenarioName)) return result;
        return yield* archive(home, workspace, start, result).pipe(
          Effect.catch((error) => Effect.succeed(incomplete(issue("studio-tool-failed")(error)))),
        );
      });
    },
  };
}
