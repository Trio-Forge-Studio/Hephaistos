import type { Atom } from "@rbxts/charm";
import { MessageEmitter } from "@rbxts/tether";
import type { World } from "./world";

export enum Message {
	Ready,
	Sync,
	Lock,
	Sell,
	Toast,
}

export type Signals = { world: Atom<World> };

interface Messages {
	[Message.Ready]: { ready: boolean };
	[Message.Sync]: { payloads: unknown };
	[Message.Lock]: { lock: boolean };
	[Message.Sell]: { slot: number };
	[Message.Toast]: { text: string };
}

export const network = MessageEmitter.create<Messages>();
