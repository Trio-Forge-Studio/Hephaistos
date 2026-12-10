import type { Scenario } from "../play.ts";

/** The game starts: the server and the client run, a player is in the game, and the viewport draws. */
const boot: Scenario = async (game) => {
	await game.step("server-runs", () =>
		game.server('return #game:GetService("Players"):GetPlayers()', {
			waitUntil: '#game:GetService("Players"):GetPlayers() > 0',
			timeoutS: 30,
		}),
	);

	await game.step("client-runs", () =>
		game.client('return game:GetService("Players").LocalPlayer.Name', {
			waitUntil: 'game:GetService("Players").LocalPlayer.Character ~= nil',
			timeoutS: 30,
		}),
	);

	await game.step("viewport-draws", () => game.screenshot("boot"));
};

export default boot;
