export const EGG_KINDS = {
	plain: { label: "Plain", price: 25, income: 1, weight: 50, color: [247, 221, 175] },
	speckled: { label: "Speckled", price: 100, income: 5, weight: 30, color: [195, 141, 103] },
	jade: { label: "Jade", price: 400, income: 22, weight: 14, color: [95, 220, 159] },
	golden: { label: "Golden", price: 1500, income: 90, weight: 5, color: [255, 195, 73] },
	obsidian: { label: "Obsidian", price: 6000, income: 400, weight: 1, color: [132, 101, 184] },
} as const;

export type EggKind = keyof typeof EGG_KINDS;
export const KIND_ORDER: readonly EggKind[] = ["plain", "speckled", "jade", "golden", "obsidian"];

export const NESTS = [1, 2, 3, 4, 5, 6] as const;
export const SLOTS = [1, 2, 3, 4, 5, 6] as const;
export const STALLS = [1, 2, 3, 4] as const;
export type NestId = (typeof NESTS)[number];
export type SlotId = (typeof SLOTS)[number];
export type StallId = (typeof STALLS)[number];
export type PlayerId = `player:${number}`;
export type OwnerId = PlayerId | "bot:1" | "bot:2";

export interface PlayerSave {
	readonly coins: number;
	readonly eggs: Readonly<Partial<Record<`${SlotId}`, EggKind>>>;
}

export const DEFAULT_PLAYER_SAVE: PlayerSave = { coins: 50, eggs: {} };

export const LOCK_DURATION = 20;
export const LOCK_COOLDOWN = 60;
export const STALL_RESTOCK = 5;
export const BOT_INTERVAL = 15;
export const STEAL_TIMEOUT = 45;

export interface SlotLocation {
	readonly at: "slot";
	readonly nest: NestId;
	readonly slot: SlotId;
}

export type CarryOrigin = { readonly kind: "hatchery" } | { readonly kind: "raid"; readonly home: SlotLocation };
export type EggLocation = SlotLocation | {
	readonly at: "carried";
	readonly by: PlayerId;
	readonly origin: CarryOrigin;
	readonly since: number;
};

export interface Egg {
	readonly id: number;
	readonly kind: EggKind;
	readonly location: EggLocation;
}

export type NestOwner = { readonly kind: "vacant" } | {
	readonly kind: "player";
	readonly id: PlayerId;
	readonly coins: number;
	readonly lockUntil: number;
	readonly lockReadyAt: number;
} | {
	readonly kind: "bot";
	readonly id: "bot:1" | "bot:2";
	readonly coins: number;
};

export interface Nest {
	readonly id: NestId;
	readonly owner: NestOwner;
}

export type StallStock = { readonly kind: "empty"; readonly restockAt: number } | {
	readonly kind: "offer";
	readonly egg: EggKind;
};

export interface Stall {
	readonly id: StallId;
	readonly stock: StallStock;
}

export interface World {
	readonly eggs: readonly Egg[];
	readonly nests: readonly Nest[];
	readonly stalls: readonly Stall[];
	readonly nextEggId: number;
	readonly nextIncomeAt: number;
	readonly nextBotAt: number;
}

export type Command =
	| { readonly type: "join"; readonly player: PlayerId; readonly save?: PlayerSave }
	| { readonly type: "leave"; readonly player: PlayerId }
	| { readonly type: "death"; readonly player: PlayerId }
	| { readonly type: "deposit"; readonly player: PlayerId }
	| { readonly type: "lock"; readonly player: PlayerId }
	| { readonly type: "buy"; readonly player: PlayerId; readonly stall: StallId }
	| { readonly type: "steal"; readonly player: PlayerId; readonly egg: number }
	| { readonly type: "sell"; readonly player: PlayerId; readonly slot: SlotId }
	| { readonly type: "tick" };

export interface GameEvent {
	readonly player: PlayerId;
	readonly text: string;
}

export interface Outcome {
	readonly world: World;
	readonly events: readonly GameEvent[];
}

export function playerId(userId: number): PlayerId {
	return `player:${userId}`;
}

export function nestFor(world: World, id: OwnerId) {
	return world.nests.find(({ owner }) => owner.kind !== "vacant" && owner.id === id);
}

export function carriedBy(world: World, id: PlayerId) {
	return world.eggs.find(({ location }) => location.at === "carried" && location.by === id);
}

export function eggAt(world: World, nest: NestId, slot: SlotId) {
	return world.eggs.find(({ location }) => location.at === "slot" && location.nest === nest && location.slot === slot);
}

export function reservedSlot(world: World, nest: NestId, slot: SlotId) {
	return world.eggs.some(({ location }) => location.at === "carried" && location.origin.kind === "raid"
		&& location.origin.home.nest === nest && location.origin.home.slot === slot);
}

export function incomeAt(world: World, nest: NestId) {
	let income = 0;
	for (const { kind, location } of world.eggs) {
		if (location.at === "slot" && location.nest === nest) income += EGG_KINDS[kind].income;
	}
	return income;
}
