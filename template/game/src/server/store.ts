import { Service, type OnStart } from "@flamework/core";
import { atom } from "@rbxts/charm";
import { server } from "@rbxts/charm-sync";
import { Janitor } from "@rbxts/janitor";
import { Players } from "@rbxts/services";
import { Message, network, type Signals } from "shared/network";
import { apply, initialState } from "shared/state";

@Service({})
export class StoreService implements OnStart {
	private readonly state = atom(initialState());
	private readonly subscriptions = new Map<Player, Janitor>();

	onStart() {
		server.connect<Signals>((player, payloads) => network.client.emit(player, Message.Sync, { payloads }));
		network.server.on(Message.Ready, (player) => {
			if (player.Parent !== Players || this.subscriptions.has(player)) return;
			const lifetime = new Janitor();
			this.subscriptions.set(player, lifetime);
			server.addSignalsToClient(player, { state: this.state });
			lifetime.Add(() => server.removeClient(player), true);
		});
		network.server.on(Message.Press, (player) => {
			if (this.subscriptions.has(player)) this.state((state) => apply(state, { type: "press" }));
		});
		Players.PlayerRemoving.Connect((player) => {
			this.subscriptions.get(player)?.Destroy();
			this.subscriptions.delete(player);
		});
	}
}
