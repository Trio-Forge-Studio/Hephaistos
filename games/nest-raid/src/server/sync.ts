import { Service, OnStart } from "@flamework/core";
import { server } from "@rbxts/charm-sync";
import { Players } from "@rbxts/services";
import { Message, network, Signals } from "shared/network";
import { SLOTS, playerId } from "shared/world";
import { StoreService, world } from "./store";

@Service({})
export class SyncService implements OnStart {
	constructor(private readonly store: StoreService) {}

	onStart() {
		server.connect<Signals>((player, payloads) => network.client.emit(player, Message.Sync, { payloads }));
		network.server.on(Message.Ready, (player) => server.addSignalsToClient(player, { world }));
		Players.PlayerRemoving.Connect((player) => server.removeClient(player));
		network.server.on(Message.Lock, (player) => this.store.dispatch({ type: "lock", player: playerId(player.UserId) }));
		network.server.on(Message.Sell, (player, data) => {
			const slot = SLOTS.find((id) => id === data.slot);
			if (slot !== undefined) this.store.dispatch({ type: "sell", player: playerId(player.UserId), slot });
		});
	}
}
