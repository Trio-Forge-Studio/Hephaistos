import { Controller, OnStart } from "@flamework/core";
import { atom } from "@rbxts/charm";
import { client, type SyncPayload } from "@rbxts/charm-sync";
import { Players } from "@rbxts/services";
import Vide, { mount } from "@rbxts/vide";
import { useAtom } from "@rbxts/vide-charm";
import { Message, network, Signals } from "shared/network";
import { World, nestFor, playerId } from "shared/world";

export const world = atom<World | undefined>(undefined);

function Hud() {
	const state = useAtom(world);
	const ownerId = playerId(Players.LocalPlayer.UserId);
	const coins = () => {
		const value = state();
		const owner = value && nestFor(value, ownerId)?.owner;
		return owner?.kind === "player" ? owner.coins : 0;
	};
	return (
		<screengui Name="NestRaid" ResetOnSpawn={false}>
			<textlabel Name="Coins" Size={UDim2.fromOffset(180, 42)} Text={() => `Coins ${coins()}`} />
		</screengui>
	);
}

@Controller({})
export class HudController implements OnStart {
	onStart() {
		client.addSignals({ world });
		network.client.on(Message.Sync, ({ payloads }) => {
			if (typeIs(payloads, "table")) client.patch<Signals>(payloads as SyncPayload<Signals>[]);
		});
		mount(Hud, Players.LocalPlayer.WaitForChild("PlayerGui"));
		network.server.emit(Message.Ready, { ready: true });
	}
}
