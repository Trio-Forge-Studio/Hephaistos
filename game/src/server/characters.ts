import { OnStart, Service } from "@flamework/core";
import { subscribe } from "@rbxts/charm";
import { Janitor } from "@rbxts/janitor";
import { Players } from "@rbxts/services";
import { nestCenter } from "shared/layout";
import { carriedBy, nestFor, playerId } from "shared/world";
import { StoreService, world } from "./store";

const DEPOSIT_RANGE = 8;

export function livingRoot(player: Player) {
	const character = player.Character;
	const humanoid = character?.FindFirstChildOfClass("Humanoid");
	const root = character?.FindFirstChild("HumanoidRootPart");
	return humanoid && humanoid.Health > 0 && root?.IsA("BasePart") ? root : undefined;
}

@Service({})
export class CharacterService implements OnStart {
	private readonly players = new Map<Player, Janitor>();

	constructor(private readonly store: StoreService) {}

	onStart() {
		Players.PlayerAdded.Connect((player) => this.join(player));
		Players.PlayerRemoving.Connect((player) => {
			this.players.get(player)?.Destroy();
			this.players.delete(player);
			this.store.dispatch({ type: "leave", player: playerId(player.UserId) });
		});
		for (const player of Players.GetPlayers()) this.join(player);

		task.spawn(() => {
			while (task.wait(0.1) > 0) {
				const state = world();
				for (const egg of state.eggs) {
					const location = egg.location;
					if (location.at !== "carried") continue;
					const nest = nestFor(state, location.by);
					const player = Players.GetPlayers().find((candidate) => playerId(candidate.UserId) === location.by);
					const root = player && livingRoot(player);
					if (nest && root && root.Position.sub(nestCenter(nest.id)).Magnitude <= DEPOSIT_RANGE) {
						this.store.dispatch({ type: "deposit", player: location.by });
					}
				}
			}
		});
	}

	private join(player: Player) {
		if (this.players.has(player)) return;
		const id = playerId(player.UserId);
		this.store.dispatch({ type: "join", player: id });
		const lifetime = new Janitor();
		const characterLifetime = lifetime.Add(new Janitor(), "Destroy");
		this.players.set(player, lifetime);

		const attach = (character: Model) => {
			characterLifetime.Cleanup();
			const humanoid = character.WaitForChild("Humanoid", 10);
			if (player.Character !== character || player.Parent !== Players || !humanoid?.IsA("Humanoid")) return;
			const updateSpeed = (carrying: boolean) => { humanoid.WalkSpeed = carrying ? 11 : 16; };
			const carrying = () => carriedBy(world(), id) !== undefined;
			updateSpeed(carrying());
			characterLifetime.Add(subscribe(carrying, updateSpeed), true);
			characterLifetime.Add(humanoid.Died.Connect(() => this.store.dispatch({ type: "death", player: id })));
		};

		lifetime.Add(player.CharacterAdded.Connect(attach));
		lifetime.Add(player.CharacterRemoving.Connect(() => {
			characterLifetime.Cleanup();
			this.store.dispatch({ type: "death", player: id });
		}));
		if (player.Character) task.spawn(attach, player.Character);
	}
}
