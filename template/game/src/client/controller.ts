import { Controller, type OnStart } from "@flamework/core";
import { atom } from "@rbxts/charm";
import { client } from "@rbxts/charm-sync";
import { Players } from "@rbxts/services";
import { mount } from "@rbxts/vide";
import { Message, network, syncPayloads, type Signals } from "shared/network";
import { initialState } from "shared/state";
import { Hud } from "./hud";

@Controller({})
export class CounterController implements OnStart {
	onStart() {
		const state = atom(initialState());
		client.addSignals({ state });
		network.client.on(Message.Sync, ({ payloads }) => client.patch<Signals>(syncPayloads(payloads)));
		mount(() => Hud(state, () => network.server.emit(Message.Press, { pressed: true })), Players.LocalPlayer.WaitForChild("PlayerGui"));
		network.server.emit(Message.Ready, { ready: true });
	}
}
