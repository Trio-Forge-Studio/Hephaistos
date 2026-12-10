import { Controller, OnStart } from "@flamework/core";
import { atom } from "@rbxts/charm";
import { client, type SyncPayload } from "@rbxts/charm-sync";
import { Players, ProximityPromptService } from "@rbxts/services";
import { mount } from "@rbxts/vide";
import { Message, network, Signals } from "shared/network";
import { World, nestFor, playerId } from "shared/world";
import { Hud } from "./hud";

export const world = atom<World | undefined>(undefined);

@Controller({})
export class NestController implements OnStart {
	onStart() {
		const toasts = atom<readonly { text: string }[]>([]);
		client.addSignals({ world });
		const owner = playerId(Players.LocalPlayer.UserId);
		ProximityPromptService.PromptShown.Connect((prompt) => {
			const state = world();
			const nest = state && nestFor(state, owner);
			if (prompt.Name === "Steal" && nest && prompt.FindFirstAncestor("Nest" + nest.id)) prompt.Enabled = false;
		});
		network.client.on(Message.Sync, ({ payloads }) => {
			if (typeIs(payloads, "table")) client.patch<Signals>(payloads as SyncPayload<Signals>[]);
		});
		network.client.on(Message.Toast, ({ text }) => {
			const toast = { text };
			toasts((current) => [...current.filter((_, index) => index >= current.size() - 2), toast]);
			task.delay(4, () => toasts((current) => current.filter((entry) => entry !== toast)));
		});
		mount(() => Hud(world, toasts), Players.LocalPlayer.WaitForChild("PlayerGui"));
		network.server.emit(Message.Ready, { ready: true });
	}
}
