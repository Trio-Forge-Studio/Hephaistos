import { KIND_ORDER, PlayerSave, SLOTS } from "shared/world";

export interface SaveProfile {
	read(): PlayerSave;
	write(save: PlayerSave): void;
	release(): void;
}

export interface SaveAdapter {
	load(userId: number, cancelled?: () => boolean, onEnded?: () => void): SaveProfile | undefined;
}

export function isPlayerSave(value: unknown): value is PlayerSave {
	if (!typeIs(value, "table")) return false;
	const { coins, eggs } = value as { coins?: unknown; eggs?: unknown };
	if (!typeIs(coins, "number") || !(coins >= 0 && coins < math.huge) || !typeIs(eggs, "table")) return false;
	for (const [slot, kind] of pairs(eggs)) {
		if (!SLOTS.some((id) => `${id}` === slot) || !KIND_ORDER.some((egg) => egg === kind)) return false;
	}
	return true;
}
