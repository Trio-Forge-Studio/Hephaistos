import { Service, OnStart } from "@flamework/core";
import { atom } from "@rbxts/charm";
import { server } from "@rbxts/charm-sync";
import { Players } from "@rbxts/services";
import { Message, network, Signals } from "shared/network";

const score = atom(50);

@Service({})
export class SyncService implements OnStart {
	onStart() {
		server.connect<Signals>((player, payloads) => network.client.emit(player, Message.Sync, { payloads }));
		network.server.on(Message.Ready, (player) => server.addSignalsToClient(player, { score }));
		Players.PlayerRemoving.Connect((player) => server.removeClient(player));
	}
}
