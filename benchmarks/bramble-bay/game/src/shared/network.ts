import type { Grade, State } from "./rules";

export const throwEvent = "BrambleThrow";

export interface Flight {
  readonly owner: number;
  readonly origin: Vector3;
  readonly target: Vector3;
  readonly launched: number;
  readonly grade: Grade;
  readonly gold: boolean;
}

export type Score = Pick<
  State,
  "catches" | "trust" | "eggs" | "charges" | "streak" | "throws" | "gain" | "last"
> & {
  readonly deadline: number;
  readonly crossed: boolean;
};

export function snapshot(state: State): Score {
  const phase = state.phase;
  return {
    catches: state.catches,
    trust: state.trust,
    eggs: state.eggs,
    charges: state.charges,
    streak: state.streak,
    throws: state.throws,
    gain: state.gain,
    last: state.last,
    deadline: phase.kind === "carrying" ? phase.deadline : 0,
    crossed: phase.kind === "carrying" && phase.crossed,
  };
}
