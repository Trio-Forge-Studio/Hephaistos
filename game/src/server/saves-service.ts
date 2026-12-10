import { OnStart, Service } from "@flamework/core";
import { subscribe } from "@rbxts/charm";
import { Players } from "@rbxts/services";
import { saveFor } from "shared/rules";
import { PlayerSave, SLOTS, playerId } from "shared/world";
import type { SaveProfile } from "./saves/adapter";
import { createProfileStoreAdapter } from "./saves/profile-store";
import { StoreService, world } from "./store";

const CREATE_SAVE_ADAPTER = createProfileStoreAdapter;
const SAVE_UNAVAILABLE = "Your save could not be opened safely. Please rejoin.";

interface ReadySession {
	readonly kind: "ready";
	readonly profile: SaveProfile;
	save: PlayerSave;
}

type Session = { readonly kind: "loading" } | ReadySession;

@Service({})
export class SavesService implements OnStart {
	private readonly adapter = CREATE_SAVE_ADAPTER();
	private readonly sessions = new Map<Player, Session>();

	constructor(private readonly store: StoreService) {}

	onStart() {
		subscribe(world, (current) => {
			for (const [player, session] of this.sessions) {
				if (session.kind !== "ready") continue;
				const save = saveFor(current, playerId(player.UserId));
				if (!save || (save.coins === session.save.coins
					&& SLOTS.every((slot) => save.eggs[`${slot}`] === session.save.eggs[`${slot}`]))) continue;
				session.save = save;
				task.defer(() => {
					if (this.sessions.get(player) !== session || session.save !== save) return;
					const [ok, problem] = pcall(() => session.profile.write(save));
					if (!ok && this.sessions.get(player) === session) {
						warn(`Could not update save for ${player.UserId}: ${problem}`);
						this.end(player, SAVE_UNAVAILABLE);
						this.release(player, session.profile);
					}
				});
			}
		});
		Players.PlayerAdded.Connect((player) => this.join(player));
		Players.PlayerRemoving.Connect((player) => this.leave(player));
		for (const player of Players.GetPlayers()) task.spawn(() => this.join(player));
	}

	private join(player: Player) {
		if (this.sessions.has(player) || player.Parent !== Players) return;
		const loading: Session = { kind: "loading" };
		this.sessions.set(player, loading);
		const cancelled = () => this.sessions.get(player) !== loading || player.Parent !== Players;
		const [ok, profile] = pcall(() => this.adapter.load(player.UserId, cancelled, () => {
			this.end(player, SAVE_UNAVAILABLE);
		}));
		if (cancelled()) {
			if (ok && profile) this.release(player, profile);
			return;
		}
		if (!ok || !profile) {
			if (!ok) warn(`Could not load save for ${player.UserId}: ${profile}`);
			this.end(player, SAVE_UNAVAILABLE);
			return;
		}

		const id = playerId(player.UserId);
		const save = profile.read();
		this.store.dispatch({ type: "join", player: id, save });
		if (!saveFor(world(), id)) {
			this.end(player, "Every nest is occupied. Please join another server.");
			this.release(player, profile);
			return;
		}
		this.sessions.set(player, { kind: "ready", profile, save });
	}

	private leave(player: Player) {
		const session = this.sessions.get(player);
		const save = saveFor(world(), playerId(player.UserId));
		this.end(player);
		if (session?.kind !== "ready") return;
		if (save) {
			const [ok, problem] = pcall(() => session.profile.write(save));
			if (!ok) warn(`Could not finish save for ${player.UserId}: ${problem}`);
		}
		this.release(player, session.profile);
	}

	private end(player: Player, kickMessage?: string) {
		const session = this.sessions.get(player);
		if (!session) return;
		this.sessions.delete(player);
		if (session.kind === "ready") this.store.dispatch({ type: "leave", player: playerId(player.UserId) });
		if (kickMessage && player.Parent === Players) player.Kick(kickMessage);
	}

	private release(player: Player, profile: SaveProfile) {
		const [ok, problem] = pcall(() => profile.release());
		if (!ok) warn(`Could not release save for ${player.UserId}: ${problem}`);
	}
}
