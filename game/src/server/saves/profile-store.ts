import { RunService } from "@rbxts/services";
import { DEFAULT_PLAYER_SAVE, PlayerSave } from "shared/world";
import { SaveAdapter, isPlayerSave } from "./adapter";
import ProfileStore from "./vendor/profile-store/ProfileStore";

const LOAD_TIMEOUT = 120;

export function createProfileStoreAdapter(name = "NestRaidPlayerSaves"): SaveAdapter {
	const persistent = ProfileStore.New<PlayerSave>(name, DEFAULT_PLAYER_SAVE);
	const store = RunService.IsStudio() ? persistent.Mock : persistent;
	return {
		load(userId, cancelled, onEnded) {
			const deadline = os.clock() + LOAD_TIMEOUT;
			// ProfileStore skips its default timeout when a Cancel callback is supplied.
			const options = cancelled && { Cancel: () => cancelled() || os.clock() >= deadline };
			const profile = store.StartSessionAsync(tostring(userId), options);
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
