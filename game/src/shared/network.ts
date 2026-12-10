import { MessageEmitter } from "@rbxts/tether";
import type { Atom } from "@rbxts/charm";
import type { SyncPayload } from "@rbxts/charm-sync";

export const enum Message {
	Ready,
	Sync,
}

export type Signals = { score: Atom<number> };

interface Messages {
	[Message.Ready]: { ready: boolean };
	[Message.Sync]: { payloads: SyncPayload<Signals>[] };
}

export const network = MessageEmitter.create<Messages>();
