import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { createStudio } from "../studio/Studio.ts";
import type { PlayReport } from "../studio/Companion.ts";
import type { Scenario } from "./Scenario.ts";
import type { Reason } from "./Verdict.ts";

export const Device = Schema.Literals(["phone", "tablet"]);
export type Device = typeof Device.Type;

type Session = Pick<Awaited<ReturnType<typeof createStudio>>, "run" | "playResult">;
const selected = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.NonEmptyString,
    name: Schema.NonEmptyString,
    width: Schema.Int.check(Schema.isGreaterThan(0)),
    height: Schema.Int.check(Schema.isGreaterThan(0)),
  }),
);

const simulator = 'local simulator = game:GetService("StudioDeviceSimulatorService")';
const select = (device: Device) => `${simulator}
assert(simulator:GetDeviceAsync() == "default", "A device simulation is already active. Stop it before running a device playtest.")
local form = Enum.DeviceForm.${device === "phone" ? "Phone" : "Tablet"}
local devices = simulator:GetDeviceListAsync()
table.sort(devices)
for _, id in devices do
  if id == "default" then continue end
  local info = simulator:GetDeviceInfoAsync(id)
  if info.IsCustom ~= false or info.DeviceForm ~= form then continue end
  assert(type(info.Name) == "string" and #info.Name > 0, "Invalid preset name.")
  assert(simulator:GetDeviceAsync() == "default", "The active device changed.")
  local ok, result = pcall(function()
    simulator:SetDeviceAsync(id)
    assert(simulator:GetDeviceAsync() == id, "Studio did not activate the selected device.")
    local size = simulator:GetResolutionAsync()
    assert(size.X > 0 and size.Y > 0 and size.X % 1 == 0 and size.Y % 1 == 0, "Invalid device resolution.")
    return {id = id, name = info.Name, width = size.X, height = size.Y}
  end)
  if ok then return result end
  if simulator:GetDeviceAsync() == id then simulator:StopSimulationAsync() end
  error(result)
end
error("No built-in ${device} preset available.")`;

const failure = (message: string): Reason => ({ code: "studio-tool-failed", message });

function reset(session: Session, id: string, round: string, deadline: number) {
  const stop = `${simulator}
local current = simulator:GetDeviceAsync()
if current == "default" then return true end
assert(current == ${JSON.stringify(id)}, "The active device changed.")
simulator:StopSimulationAsync()
return simulator:GetDeviceAsync() == "default"`;
  const restore = async (): Promise<boolean> => {
    try {
      return (await session.run(stop)).output === "true";
    } catch (error) {
      if (
        !(error instanceof Error && error.message.includes("Studio is not in edit mode")) ||
        Date.now() >= deadline
      )
        return false;
      const state = await session.playResult(round);
      if (state.status === "running") await delay(250);
      return restore();
    }
  };
  const failed = failure(
    "Could not restore the default device. Check Studio's Device Simulator before retrying.",
  );
  return Effect.tryPromise({ try: restore, catch: () => failed }).pipe(
    Effect.flatMap((ok) => (ok ? Effect.void : Effect.fail(failed))),
  );
}

export const withDevice = <A extends Pick<PlayReport, "steps">>(
  session: Session,
  device: Device,
  round: string,
  scenario: Scenario,
  play: (scenario: Scenario) => Effect.Effect<A, Reason>,
) =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const { output } = yield* Effect.tryPromise({
        try: () => session.run(select(device)),
        catch: (error) =>
          failure(
            `Could not activate a ${device} preset. ${error instanceof Error ? error.message : "Check Studio's Device Simulator."}`,
          ),
      });
      const { id, ...profile } = yield* Schema.decodeEffect(selected)(output).pipe(
        Effect.mapError(() =>
          failure("Studio returned an invalid device profile. Check the Device Simulator."),
        ),
      );
      const expected = { id, width: profile.width, height: profile.height };
      const probe = {
        id: "@device",
        timeout: 5,
        wait_for: [
          {
            client: `(function()
        ${simulator}
        local size = simulator:GetResolutionAsync()
        return {id = simulator:GetDeviceAsync(), width = size.X, height = size.Y}
      end)()`,
            equals: expected,
          },
        ],
        expect: [],
      };
      const steps = [probe, ...scenario.step];
      const deadline =
        Date.now() + 45_000 + steps.reduce((ms, step) => ms + step.timeout * 2000, 0);
      const report = yield* restore(Effect.suspend(() => play({ ...scenario, step: steps }))).pipe(
        Effect.onExit(() => reset(session, id, round, deadline)),
      );
      const [check, ...actual] = report.steps;
      if (
        check?.id !== probe.id ||
        check.outcome !== "passed" ||
        check.checks[0] !== true ||
        !isDeepStrictEqual(check.observed[0]?.client, expected)
      )
        return yield* Effect.fail(
          failure(
            `Play did not confirm the requested ${device} preset and resolution. ${check?.message ?? ""}`.trim(),
          ),
        );
      return { profile, deviceCheck: check, report: { ...report, steps: actual } };
    }),
  );
