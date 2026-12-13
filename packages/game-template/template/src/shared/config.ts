// @game-feature points-per-tap Gameplay | Points per tap | Each tap adds one point to the score.
// @game-feature starting-score Progression | Starting score | New players start with zero points.

export const config = {
  startingCount: 0,
  perPress: 1,
  products: new Map<number, number>(),
} as const;
