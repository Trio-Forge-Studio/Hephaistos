import DataForge from "@rbxts/dataforge";
import { RunService } from "@rbxts/services";
import { DEFAULT_PLAYER_SAVE } from "shared/world";
import { SaveAdapter, isPlayerSave } from "./adapter";

export function createDataForgeAdapter(name = "NestRaidPlayerSavesDataForge"): SaveAdapter {
	const scheduler = DataForge.schedulers.roblox.create();
	const config = {
		name,
		template: DEFAULT_PLAYER_SAVE,
		predicate: (save: unknown) => save === undefined || isPlayerSave(save),
		_hook: RunService.IsStudio() ? DataForge.hooks.memory.create(scheduler) : DataForge.hooks.roblox.create(),
	};
	const store = DataForge.create_store(config);
	game.BindToClose(() => store.close());
	return {
		load(userId, cancelled, onEnded) {
			if (cancelled?.()) return undefined;
			const result = store.load(tostring(userId), [userId]);
			if (!result.success) error(`${result.error.type}: ${result.error.message}`);
			const profile = result.value;
			if (cancelled?.()) {
				profile.unload();
				return undefined;
			}
			if (onEnded) profile.on_closed(onEnded);
			return {
				read() { return profile.get_data(); },
				write(save) {
					const updated = profile.update(() => save);
					if (!updated.success) error(`${updated.error.type}: ${updated.error.message}`);
				},
				release() { profile.unload(); },
			};
		},
	};
}
