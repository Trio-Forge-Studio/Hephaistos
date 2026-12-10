import {
	BOT_INTERVAL, Command, EGG_KINDS, Egg, EggKind, GameEvent, KIND_ORDER, LOCK_COOLDOWN, LOCK_DURATION,
	DEFAULT_PLAYER_SAVE, NESTS, Nest, NestId, NestOwner, Outcome, PlayerId, PlayerSave, SLOTS, STALLS,
	STALL_RESTOCK, STEAL_TIMEOUT, SlotId, SlotLocation, StallId, World, carriedBy, eggAt, incomeAt, nestFor, reservedSlot,
} from "./world";

export function initialWorld(now: number): World {
	let nextEggId = 1;
	const eggs: Egg[] = [];
	for (const nest of [1, 2] as const) {
		eggs.push(
			{ id: nextEggId++, kind: "plain", location: { at: "slot", nest, slot: 1 } },
			{ id: nextEggId++, kind: "plain", location: { at: "slot", nest, slot: 2 } },
			{ id: nextEggId++, kind: "speckled", location: { at: "slot", nest, slot: 3 } },
		);
	}
	return {
		eggs, nextEggId,
		nests: NESTS.map((id): Nest => ({
			id,
			owner: id === 1 ? { kind: "bot", id: "bot:1", coins: 0 }
				: id === 2 ? { kind: "bot", id: "bot:2", coins: 0 } : { kind: "vacant" },
		})),
		stalls: STALLS.map((id) => ({ id, stock: { kind: "empty", restockAt: now + STALL_RESTOCK } })),
		nextIncomeAt: now + 1,
		nextBotAt: now + BOT_INTERVAL,
	};
}

function changeOwner(world: World, nest: NestId, owner: NestOwner): World {
	return { ...world, nests: world.nests.map((old) => old.id === nest ? { id: nest, owner } : old) };
}

function freeSlot(world: World, nest: NestId) {
	return SLOTS.find((slot) => eggAt(world, nest, slot) === undefined && !reservedSlot(world, nest, slot));
}

function placeEgg(world: World, egg: Egg, location: SlotLocation): World {
	return { ...world, eggs: world.eggs.map((old) => old.id === egg.id ? { ...egg, location } : old) };
}

function returnCarry(world: World, player: PlayerId): World {
	const egg = carriedBy(world, player);
	if (!egg || egg.location.at !== "carried") return world;
	const origin = egg.location.origin;
	if (origin.kind === "raid") return placeEgg(world, egg, origin.home);
	return { ...world, eggs: world.eggs.filter((old) => old.id !== egg.id) };
}

function emptyStall(world: World, stall: StallId, now: number): World {
	return {
		...world,
		stalls: world.stalls.map((old) => old.id === stall
			? { id: stall, stock: { kind: "empty", restockAt: now + STALL_RESTOCK } } : old),
	};
}

function addEgg(world: World, kind: EggKind, location: Egg["location"]): World {
	const egg = { id: world.nextEggId, kind, location };
	return { ...world, nextEggId: egg.id + 1, eggs: [...world.eggs, egg] };
}

export function saveFor(world: World, player: PlayerId): PlayerSave | undefined {
	const nest = nestFor(world, player);
	if (nest?.owner.kind !== "player") return undefined;
	const eggs: Partial<Record<`${SlotId}`, EggKind>> = {};
	let unplaced: EggKind | undefined;
	for (const { kind, location } of world.eggs) {
		if (location.at === "slot") {
			if (location.nest === nest.id) eggs[`${location.slot}`] = kind;
		} else if (location.origin.kind === "raid") {
			const home = location.origin.home;
			if (home.nest === nest.id) eggs[`${home.slot}`] = kind;
		} else if (location.by === player) {
			unplaced = kind;
		}
	}
	if (unplaced !== undefined) {
		const slot = SLOTS.find((id) => eggs[`${id}`] === undefined);
		if (slot !== undefined) eggs[`${slot}`] = unplaced;
	}
	return { coins: nest.owner.coins, eggs };
}

function rollKind(random: () => number): EggKind {
	let roll = random() * 100;
	for (const kind of KIND_ORDER) {
		roll -= EGG_KINDS[kind].weight;
		if (roll < 0) return kind;
	}
	return "obsidian";
}

function buyForBots(world: World, now: number): World {
	let updated = { ...world, nextBotAt: now + BOT_INTERVAL };
	for (const { id, owner } of world.nests) {
		if (owner.kind !== "bot") continue;
		const slot = freeSlot(updated, id);
		if (slot === undefined) continue;
		let best: { id: StallId; kind: EggKind; price: number } | undefined;
		for (const stall of updated.stalls) {
			if (stall.stock.kind !== "offer") continue;
			const price = EGG_KINDS[stall.stock.egg].price;
			if (price <= owner.coins && (best === undefined || price > best.price)) {
				best = { id: stall.id, kind: stall.stock.egg, price };
			}
		}
		if (best === undefined) continue;
		updated = emptyStall(updated, best.id, now);
		updated = changeOwner(updated, id, { ...owner, coins: owner.coins - best.price });
		updated = addEgg(updated, best.kind, { at: "slot", nest: id, slot });
	}
	return updated;
}

function tick(world: World, now: number, random: () => number): World {
	let updated = world;
	for (const egg of world.eggs) {
		const location = egg.location;
		if (location.at === "carried" && location.origin.kind === "raid" && now >= location.since + STEAL_TIMEOUT) {
			updated = placeEgg(updated, egg, location.origin.home);
		}
	}

	const pay = now >= updated.nextIncomeAt;
	const unlock = updated.nests.some(({ owner }) => owner.kind === "player" && owner.lockUntil > 0 && now >= owner.lockUntil);
	if (pay || unlock) {
		let nextIncomeAt = updated.nextIncomeAt;
		let seconds = 0;
		while (now >= nextIncomeAt) {
			seconds++;
			nextIncomeAt++;
		}
		const paid = updated;
		updated = {
			...paid, nextIncomeAt,
			nests: paid.nests.map((nest): Nest => {
				const owner = nest.owner;
				if (owner.kind === "vacant") return nest;
				const coins = owner.coins + incomeAt(paid, nest.id) * seconds;
				if (owner.kind === "bot") return { id: nest.id, owner: { ...owner, coins } };
				const lockUntil = now >= owner.lockUntil ? 0 : owner.lockUntil;
				return { id: nest.id, owner: { ...owner, coins, lockUntil } };
			}),
		};
	}

	const due = updated.stalls.some(({ stock }) => stock.kind === "empty" && now >= stock.restockAt);
	if (due) {
		updated = {
			...updated,
			stalls: updated.stalls.map((stall) => stall.stock.kind === "empty" && now >= stall.stock.restockAt
				? { id: stall.id, stock: { kind: "offer", egg: rollKind(random) } } : stall),
		};
	}
	return now >= updated.nextBotAt ? buyForBots(updated, now) : updated;
}

export function apply(world: World, command: Command, now: number, random: () => number): Outcome {
	const result = (updated = world, events: readonly GameEvent[] = []): Outcome => ({ world: updated, events });

	if (command.type === "tick") return result(tick(world, now, random));
	const nest = nestFor(world, command.player);
	if (command.type === "join") {
		if (nest) return result();
		const available = world.nests.find(({ owner }) => owner.kind === "vacant");
		if (!available) return result();
		const save = command.save ?? DEFAULT_PLAYER_SAVE;
		let updated = changeOwner(world, available.id, {
			kind: "player", id: command.player, coins: save.coins, lockUntil: 0, lockReadyAt: 0,
		});
		for (const slot of SLOTS) {
			const kind = save.eggs[`${slot}`];
			if (kind !== undefined) updated = addEgg(updated, kind, { at: "slot", nest: available.id, slot });
		}
		return result(updated);
	}
	if (!nest || nest.owner.kind !== "player") return result();
	const owner = nest.owner;

	switch (command.type) {
		case "leave": {
			const updated = returnCarry(world, command.player);
			const empty = changeOwner(updated, nest.id, { kind: "vacant" });
			return result({
				...empty,
				eggs: empty.eggs.filter(({ location }) => location.at === "slot"
					? location.nest !== nest.id
					: location.origin.kind !== "raid" || location.origin.home.nest !== nest.id),
			});
		}
		case "death":
			return result(returnCarry(world, command.player));
		case "buy": {
			const stall = world.stalls.find(({ id }) => id === command.stall);
			if (!stall || stall.stock.kind !== "offer" || carriedBy(world, command.player) || freeSlot(world, nest.id) === undefined) {
				return result();
			}
			const kind = stall.stock.egg;
			const price = EGG_KINDS[kind].price;
			if (owner.coins < price) return result();
			const updated = changeOwner(world, nest.id, { ...owner, coins: owner.coins - price });
			return result(addEgg(emptyStall(updated, stall.id, now), kind, {
				at: "carried", by: command.player, origin: { kind: "hatchery" }, since: now,
			}));
		}
		case "deposit": {
			const egg = carriedBy(world, command.player);
			const slot = freeSlot(world, nest.id);
			if (!egg || egg.location.at !== "carried" || slot === undefined) return result();
			const updated = placeEgg(world, egg, { at: "slot", nest: nest.id, slot });
			if (egg.location.origin.kind === "hatchery") return result(updated);
			const home = egg.location.origin.home.nest;
			const victim = world.nests.find(({ id }) => id === home)?.owner;
			const label = EGG_KINDS[egg.kind].label;
			const events: GameEvent[] = [{ player: command.player, text: `Raid complete. ${label} egg secured!` }];
			if (victim?.kind === "player") events.push({ player: victim.id, text: `A raider stole your ${label} egg.` });
			return result(updated, events);
		}
		case "steal": {
			const egg = world.eggs.find(({ id }) => id === command.egg);
			if (!egg || egg.location.at !== "slot" || egg.location.nest === nest.id
				|| carriedBy(world, command.player) || freeSlot(world, nest.id) === undefined) return result();
			const home = egg.location;
			const victim = world.nests.find(({ id }) => id === home.nest)?.owner;
			if (!victim || victim.kind === "vacant" || (victim.kind === "player" && now < victim.lockUntil)) return result();
			const location = { at: "carried", by: command.player, origin: { kind: "raid", home }, since: now } as const;
			return result({ ...world, eggs: world.eggs.map((old) => old.id === egg.id ? { ...old, location } : old) });
		}
		case "lock":
			return now < owner.lockReadyAt ? result() : result(changeOwner(world, nest.id, {
				...owner, lockUntil: now + LOCK_DURATION, lockReadyAt: now + LOCK_COOLDOWN,
			}));
		case "sell": {
			const egg = eggAt(world, nest.id, command.slot);
			if (!egg) return result();
			const price = EGG_KINDS[egg.kind].price / 2;
			const updated = changeOwner(world, nest.id, { ...owner, coins: owner.coins + price });
			return result({ ...updated, eggs: updated.eggs.filter(({ id }) => id !== egg.id) });
		}
		default: {
			const exhaustive: never = command;
			return exhaustive;
		}
	}
}
