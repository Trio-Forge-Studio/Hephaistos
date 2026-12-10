import ProfileStore from "@rbxts/profile-store";
import { RunService } from "@rbxts/services";
import { DEFAULT_PLAYER_SAVE, PlayerSave } from "shared/world";
import { SaveAdapter, isPlayerSave } from "./adapter";

export function createProfileStoreAdapter(name = "NestRaidPlayerSaves"): SaveAdapter {
	const persistent = ProfileStore.New<PlayerSave>(name, DEFAULT_PLAYER_SAVE);
	const store = RunService.IsStudio() ? persistent.Mock : persistent;
	return {
		load(userId, cancelled, onEnded) {
			const profile = store.StartSessionAsync(tostring(userId), { Cancel: cancelled });
			if (profile === undefined) return undefined;
			if (!isPlayerSave(profile.Data)) {
				profile.EndSession();
				error("ProfileStore returned invalid player data");
			}
			profile.AddUserId(userId);
			if (onEnded) profile.OnSessionEnd.Connect(onEnded);
			return {
				read() { return profile.Data; },
				write(save) {
					assert(profile.IsActive(), "ProfileStore session ended");
					profile.Data = { ...save, eggs: { ...save.eggs } };
				},
				release() { profile.EndSession(); },
			};
		},
	};
}
