import { OnStart, Service } from "@flamework/core";
import { atom } from "@rbxts/charm";
import { Players, Workspace } from "@rbxts/services";
import { Message, network } from "shared/network";
import { apply, initialWorld } from "shared/rules";
import { Command, playerId } from "shared/world";

export const world = atom(initialWorld(Workspace.GetServerTimeNow()));

@Service({})
export class StoreService implements OnStart {
	private readonly random = new Random();

	onStart() {
		task.spawn(() => {
			while (task.wait(0.2) > 0) this.dispatch({ type: "tick" });
		});
	}

	dispatch(command: Command) {
		const current = world();
		const result = apply(current, command, Workspace.GetServerTimeNow(), () => this.random.NextNumber());
		if (result.world !== current) world(result.world);
		for (const event of result.events) {
			const recipient = Players.GetPlayers().find((player) => playerId(player.UserId) === event.player);
			if (recipient) network.client.emit(recipient, Message.Toast, { text: event.text });
		}
	}
}
