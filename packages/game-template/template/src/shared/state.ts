export type State = { readonly count: number };

export function increment(state: State, amount: number): State {
  return { count: state.count + amount };
}
