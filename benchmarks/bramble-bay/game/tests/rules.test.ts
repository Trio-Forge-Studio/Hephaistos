import { expect, test } from "bun:test";
import { config } from "../src/shared/config";
import { advance, canThrow, grade, launch, start, zoneAt, type State } from "../src/shared/rules";

const land = (state: State, distance: number) =>
  advance(launch(state, 0, grade(distance)), config.flightSeconds, "home");
const three = () => land(land(land(start(), 0), 2), 0);
const steal = () => advance(three(), 5, "nest");

test("a throw resolves once, only after landing, and cannot be stacked", () => {
  const flying = launch(start(), 10, "Catch");
  expect(launch(flying, 10.1, "Perfect")).toBe(flying);
  expect(advance(flying, 10.2, "home")).toBe(flying);
  const caught = advance(flying, 11, "home");
  expect(caught).toMatchObject({ catches: 1, throws: 1, trust: 1, last: "Catch" });
  expect(advance(caught, 12, "home")).toBe(caught);
  expect(advance(flying, 11, "dead").catches).toBe(0);
});

test("edge hits count, a perfect golden berry pays four, a miss breaks the streak", () => {
  expect(grade(config.perfectRadius)).toBe("Perfect");
  expect(grade(config.catchRadius)).toBe("Catch");
  expect(three()).toMatchObject({ trust: 7, gain: 4, streak: 3, charges: 3 });
  expect(land(three(), config.catchRadius + 0.1)).toMatchObject({
    trust: 7,
    gain: 0,
    streak: 0,
    charges: 3,
    last: "Miss",
  });
});

test("one player's charge and egg cannot be borrowed by another player", () => {
  const other = start();
  expect(steal()).toMatchObject({ last: "Taken", charges: 0, phase: { kind: "carrying" } });
  expect(advance(other, 5, "nest")).toBe(other);
  expect(advance(other, 6, "home")).toMatchObject({ throws: 0, catches: 0, eggs: 0, trust: 0 });
});

test("bank requires a bridge crossing, forbids throws while carrying and pays only once", () => {
  const carrying = steal();
  expect(advance(carrying, 6, "home")).toBe(carrying);
  expect(launch(carrying, 6, "Perfect")).toBe(carrying);
  const banked = advance(advance(carrying, 7, "bridge"), 10, "home");
  expect(banked).toMatchObject({
    eggs: 1,
    trust: 7 + config.eggTrust,
    gain: config.eggTrust,
    last: "Banked",
  });
  expect(advance(banked, 11, "home")).toBe(banked);
  expect(advance(banked, 12, "nest")).toBe(banked);
});

test("water, a reset, and the exact expiry boundary forfeit the egg and the streak", () => {
  for (const zone of ["water", "dead", "home"] as const) {
    const crossed = advance(steal(), 7, "bridge");
    const result = advance(crossed, zone === "home" ? 5 + config.raidSeconds : 8, zone);
    expect(result).toMatchObject({
      eggs: 0,
      trust: 7,
      charges: 0,
      streak: 0,
      phase: { kind: "free" },
    });
    expect(result.last).toBe(zone === "home" ? "Expired" : "Splash");
  }
});

test("the dock, checkpoint and nest are distinct, including vertical bounds", () => {
  expect(canThrow(0, 4, 17)).toBe(true);
  expect(canThrow(32, 4, -6)).toBe(false);
  expect(zoneAt(0, 4, 17)).toBe("home");
  expect(zoneAt(24, 4, 13)).toBe("bridge");
  expect(zoneAt(32, 4, -6)).toBe("nest");
  expect(zoneAt(32, 40, -6)).toBe("away");
  expect(zoneAt(32, -1, -6)).toBe("water");
});
