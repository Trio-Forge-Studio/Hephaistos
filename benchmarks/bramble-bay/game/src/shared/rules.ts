import { config } from "./config";

export type Grade = "Miss" | "Catch" | "Perfect";
export type Result = Grade | "Ready" | "Taken" | "Banked" | "Splash" | "Expired";
export type Zone = "home" | "nest" | "bridge" | "water" | "away" | "dead";
type Phase =
  | { readonly kind: "free" }
  | { readonly kind: "flying"; readonly grade: Grade; readonly landing: number }
  | { readonly kind: "carrying"; readonly deadline: number; readonly crossed: boolean };

export interface State {
  readonly catches: number;
  readonly trust: number;
  readonly streak: number;
  readonly eggs: number;
  readonly charges: number;
  readonly throws: number;
  readonly gain: number;
  readonly last: Result;
  readonly phase: Phase;
}

export function start(): State {
  return {
    catches: 0,
    trust: 0,
    streak: 0,
    eggs: 0,
    charges: 0,
    throws: 0,
    gain: 0,
    last: "Ready",
    phase: { kind: "free" },
  };
}

export function grade(distance: number): Grade {
  if (distance <= config.perfectRadius) return "Perfect";
  return distance <= config.catchRadius ? "Catch" : "Miss";
}

export function golden(streak: number) {
  return (streak + 1) % config.goldEvery === 0;
}

export function launch(state: State, now: number, result: Grade): State {
  if (state.phase.kind !== "free") return state;
  return {
    ...state,
    throws: state.throws + 1,
    phase: { kind: "flying", grade: result, landing: now + config.flightSeconds },
  };
}

function resolve(state: State, result: Grade): State {
  if (result === "Miss")
    return { ...state, streak: 0, gain: 0, last: result, phase: { kind: "free" } };
  const gain = (result === "Perfect" ? 2 : 1) * (golden(state.streak) ? 2 : 1);
  return {
    ...state,
    gain,
    last: result,
    streak: state.streak + 1,
    catches: state.catches + 1,
    charges: state.charges < config.nestCost ? state.charges + 1 : state.charges,
    trust: state.trust + gain,
    phase: { kind: "free" },
  };
}

export function advance(state: State, now: number, zone: Zone): State {
  const phase = state.phase;
  const lost = zone === "water" || zone === "dead";
  if (lost || (phase.kind === "carrying" && now >= phase.deadline)) {
    if (phase.kind === "free" && (zone === "dead" || state.last === "Splash")) return state;
    return {
      ...state,
      streak: 0,
      gain: 0,
      last: lost ? "Splash" : "Expired",
      phase: { kind: "free" },
    };
  }
  if (phase.kind === "flying") return now >= phase.landing ? resolve(state, phase.grade) : state;
  if (phase.kind === "carrying") {
    if (zone === "bridge" && !phase.crossed)
      return { ...state, phase: { ...phase, crossed: true } };
    if (zone !== "home" || !phase.crossed) return state;
    return {
      ...state,
      eggs: state.eggs + 1,
      trust: state.trust + config.eggTrust,
      gain: config.eggTrust,
      last: "Banked",
      phase: { kind: "free" },
    };
  }
  if (zone !== "nest" || state.charges < config.nestCost) return state;
  return {
    ...state,
    charges: 0,
    gain: 0,
    last: "Taken",
    phase: { kind: "carrying", deadline: now + config.raidSeconds, crossed: false },
  };
}

export function canThrow(x: number, height: number, z: number) {
  return x >= -10 && x <= 10 && z >= 6 && z <= 26 && height > 1 && height <= 12;
}

export function zoneAt(x: number, height: number, z: number): Zone {
  if (height < 0) return "water";
  if (height > 12) return "away";
  const near = (point: { x: number; z: number }, radius: number) =>
    (x - point.x) ** 2 + (z - point.z) ** 2 <= radius ** 2;
  if (near(config.nest, 4.8)) return "nest";
  if (near(config.home, 6)) return "home";
  if (near(config.path[1], 6.5)) return "bridge";
  return "away";
}
