import { Controller, OnStart } from "@flamework/core";
import { atom } from "@rbxts/charm";
import { client } from "@rbxts/charm-sync";
import { Players } from "@rbxts/services";
import Vide, { mount } from "@rbxts/vide";
import { useAtom } from "@rbxts/vide-charm";
import { Message, network, Signals } from "shared/network";

const score = atom(0);

function Hud() {
	const coins = useAtom(score);
	return (
		<screengui Name="NestRaid" ResetOnSpawn={false}>
			<textlabel Name="Coins" Size={UDim2.fromOffset(180, 42)} Text={() => `Coins ${coins()}`} />
		</screengui>
	);
}

@Controller({})
export class HudController implements OnStart {
	onStart() {
		client.addSignals({ score });
		network.client.on(Message.Sync, ({ payloads }) => client.patch<Signals>(payloads));
		mount(Hud, Players.LocalPlayer.WaitForChild("PlayerGui"));
		network.server.emit(Message.Ready, { ready: true });
	}
}
