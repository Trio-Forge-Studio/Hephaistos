import { increment, type State } from "../shared/state";

export interface Save extends State {
  readonly receipts: Readonly<Partial<Record<string, true>>>;
}

export function grant(save: Save, id: string, amount: number): Save {
  if (save.receipts[id]) return save;
  return { ...increment(save, amount), receipts: { ...save.receipts, [id]: true } };
}
