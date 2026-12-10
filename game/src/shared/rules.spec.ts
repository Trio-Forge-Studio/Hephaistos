import { describe, expect, it } from "@rbxts/jest-globals";
import { apply, initialWorld, saveFor } from "./rules";
import { type Command, type Egg, type PlayerId, type World } from "./world";

const player: PlayerId = "player:101";
const neighbor: PlayerId = "player:102";

function act(world: World, command: Command, now = 5, roll = 0): World {
	return apply(world, command, now, () => roll).world;
}

function joined(): World {
	return act(initialWorld(0), { type: "join", player }, 0);
}

function stocked(roll = 0): World {
	return act(joined(), { type: "tick" }, 5, roll);
}

function bought(): World {
	return act(stocked(), { type: "buy", player, stall: 1 });
}

function deposited(): World {
	return act(bought(), { type: "deposit", player });
}

function raided(): World {
	return act(joined(), { type: "steal", player, egg: 1 });
}

function coins(world: World, id = player): number {
	const nest = world.nests.find(({ owner }) => owner.kind === "player" && owner.id === id);
	assert(nest?.owner.kind === "player", "expected a player nest");
	return nest.owner.coins;
}

function slotEggs(world: World, nest: number): readonly Egg[] {
	return world.eggs.filter(({ location }) => location.at === "slot" && location.nest === nest);
}

describe("Nest Raid rules", () => {
	it("gives a joining player a vacant nest and 50 coins", () => {
		const world = joined();
		expect(world.nests.find(({ id }) => id === 3)?.owner).toEqual({
			kind: "player", id: player, coins: 50, lockUntil: 0, lockReadyAt: 0,
		});
		expect(slotEggs(world, 3)).toEqual([]);
	});

	it("keeps a player's balance and single nest when they join again", () => {
		const world = act(bought(), { type: "join", player });
		expect(world.nests.filter(({ owner }) => owner.kind === "player")).toHaveLength(1);
		expect(coins(world)).toBe(25);
	});

	it("restores coins and exact egg slots with fresh IDs in the assigned nest", () => {
		const base = joined();
		const save = { coins: 37.5, eggs: { "2": "jade", "6": "golden" } } as const;
		const world = act(base, { type: "join", player: neighbor, save });
		expect(coins(world, neighbor)).toBe(37.5);
		expect(slotEggs(world, 4)).toEqual([
			{ id: base.nextEggId, kind: "jade", location: { at: "slot", nest: 4, slot: 2 } },
			{ id: base.nextEggId + 1, kind: "golden", location: { at: "slot", nest: 4, slot: 6 } },
		]);
		expect(world.nextEggId).toBe(base.nextEggId + 2);
		expect(saveFor(world, neighbor)).toEqual(save);
	});

	it("saves the balance and nest eggs while excluding carried eggs and other nests", () => {
		const world = act(deposited(), { type: "steal", player, egg: 1 });
		expect(saveFor(world, player)).toEqual({ coins: 25, eggs: { "1": "plain" } });
		expect(saveFor(world, neighbor)).toBeUndefined();
	});

	it("charges for an egg and puts it in the buyer's hands", () => {
		const world = bought();
		expect(coins(world)).toBe(25);
		expect(world.stalls.find(({ id }) => id === 1)?.stock.kind).toBe("empty");
		expect(world.eggs.find(({ location }) => location.at === "carried")).toMatchObject({
			kind: "plain", location: { at: "carried", by: player },
		});
	});

	it("rejects a purchase the player cannot afford", () => {
		const world = act(stocked(0.6), { type: "buy", player, stall: 1 });
		expect(coins(world)).toBe(50);
		expect(world.stalls.find(({ id }) => id === 1)?.stock).toEqual({ kind: "offer", egg: "speckled" });
		expect(world.eggs.some(({ location }) => location.at === "carried")).toBe(false);
	});

	it("rejects a purchase when the buyer's nest is full", () => {
		const ready = stocked();
		const full: World = {
			...ready,
			nextEggId: 13,
			eggs: [...ready.eggs, ...([1, 2, 3, 4, 5, 6] as const).map((slot): Egg => ({
				id: 6 + slot, kind: "plain", location: { at: "slot", nest: 3, slot },
			}))],
		};
		const world = act(full, { type: "buy", player, stall: 1 });
		expect(coins(world)).toBe(50);
		expect(world.eggs).toEqual(full.eggs);
		expect(world.stalls).toEqual(full.stalls);
	});

	it("puts the purchased egg into the first free slot on deposit", () => {
		const carry = bought();
		const egg = carry.eggs.find(({ location }) => location.at === "carried");
		assert(egg, "expected a purchased egg");
		const world = act(carry, { type: "deposit", player });
		expect(slotEggs(world, 3)).toEqual([{ ...egg, location: { at: "slot", nest: 3, slot: 1 } }]);
		expect(world.eggs.some(({ location }) => location.at === "carried")).toBe(false);
	});

	it("pays income for eggs in slots on each elapsed second", () => {
		const world = act(deposited(), { type: "tick" }, 8);
		expect(coins(world)).toBe(28);
		expect(coins(act(world, { type: "tick" }, 8))).toBe(28);
	});

	it("pays no income for an egg held in the player's hands", () => {
		expect(coins(act(bought(), { type: "tick" }, 8))).toBe(25);
	});

	it("moves a stolen egg from its home slot to the raider's hands", () => {
		const world = raided();
		expect(slotEggs(world, 1).map(({ id }) => id)).toEqual([2, 3]);
		expect(world.eggs.find(({ id }) => id === 1)?.location).toMatchObject({ at: "carried", by: player });
	});

	it("returns a stolen egg to its home slot when the raid times out", () => {
		const beforeTimeout = act(raided(), { type: "tick" }, 49);
		expect(beforeTimeout.eggs.find(({ id }) => id === 1)?.location.at).toBe("carried");
		const world = act(beforeTimeout, { type: "tick" }, 50);
		expect(world.eggs.find(({ id }) => id === 1)?.location).toEqual({ at: "slot", nest: 1, slot: 1 });
	});

	it("returns the stolen egg immediately if the raider dies", () => {
		const world = act(raided(), { type: "death", player }, 6);
		expect(world.eggs.find(({ id }) => id === 1)?.location).toEqual({ at: "slot", nest: 1, slot: 1 });
	});

	it("blocks a steal while the victim's nest is locked", () => {
		const neighbors = act(deposited(), { type: "join", player: neighbor });
		const egg = slotEggs(neighbors, 3)[0];
		const locked = act(neighbors, { type: "lock", player });
		const command = { type: "steal", player: neighbor, egg: egg.id } as const;
		expect(act(locked, command, 24).eggs.find(({ id }) => id === egg.id)?.location).toEqual(egg.location);
		expect(act(locked, command, 25).eggs.find(({ id }) => id === egg.id)?.location)
			.toMatchObject({ at: "carried", by: neighbor });
	});

	it("removes a sold egg and pays half its purchase price", () => {
		const world = act(deposited(), { type: "sell", player, slot: 1 });
		expect(coins(world)).toBe(37.5);
		expect(slotEggs(world, 3)).toEqual([]);
	});

	it("makes a bot buy the most expensive offer it can afford", () => {
		const world = initialWorld(0);
		const rolls = [0, 0.6, 0.9, 0];
		let nextRoll = 0;
		const updated = apply(world, { type: "tick" }, 15, () => rolls[nextRoll++]).world;
		expect(slotEggs(updated, 1).find(({ location }) => location.at === "slot" && location.slot === 4)?.kind)
			.toBe("speckled");
		expect(updated.nests.find(({ id }) => id === 1)?.owner).toMatchObject({ coins: 5 });
		expect(updated.stalls.find(({ id }) => id === 3)?.stock).toEqual({ kind: "offer", egg: "jade" });
	});

	it("keeps one copy of each egg and one occupant per slot or carrier through a raid", () => {
		const home = deposited();
		const steal = act(home, { type: "steal", player, egg: 1 });
		const secured = act(steal, { type: "deposit", player });
		for (const world of [home, steal, secured]) {
			expect(world.eggs).toHaveLength(home.eggs.size());
			expect(new Set(world.eggs.map(({ id }) => id)).size()).toBe(home.eggs.size());
			const occupied = world.eggs.map(({ location }) => location.at === "slot"
				? `slot:${location.nest}:${location.slot}`
				: location.by);
			expect(new Set(occupied).size()).toBe(world.eggs.size());
		}
		expect(secured.eggs.find(({ id }) => id === 1)?.location).toEqual({ at: "slot", nest: 3, slot: 2 });
	});
});
