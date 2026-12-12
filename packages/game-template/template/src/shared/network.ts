// @game-system counter-network Counter networking

import type { Atom } from "@rbxts/charm";
import type { SyncPayload } from "@rbxts/charm-sync";
import { MessageEmitter } from "@rbxts/tether";
import type { State } from "./state";

export enum Message {
  Ready,
  Press,
  Sync,
}

export type Signals = Record<string, Atom<State>>;

export function signalKey(player: Player) {
  return "player:" + tostring(player.UserId);
}

interface Messages {
  [Message.Ready]: { ready: boolean };
  [Message.Press]: { pressed: boolean };
  [Message.Sync]: { payloads: unknown };
}

export const network = MessageEmitter.create<Messages>();

export function syncPayloads(payloads: unknown): SyncPayload<Signals>[] {
  assert(typeIs(payloads, "table"), "The sync message holds no list of payloads");
  return payloads as SyncPayload<Signals>[];
}
