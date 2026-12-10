import type { Scenario } from "../play.ts";

/** Both sides run, and the client renders state received from the server. */
const boot: Scenario = async (game) => {
	await game.step("server-runs", () =>
		game.server('return #game:GetService("Players"):GetPlayers()', {
			waitUntil: '#game:GetService("Players"):GetPlayers() > 0',
			timeoutS: 15,
		}),
	);

	await game.step("client-renders-synced-coins", () => game.client(`
		local player = game:GetService("Players").LocalPlayer
		local gui = player:WaitForChild("PlayerGui", 10)
		assert(gui, "PlayerGui did not load")
		local hud = gui:WaitForChild("NestRaid", 10)
		assert(hud, "Nest Raid HUD did not mount")
		local deadline = os.clock() + 8
		repeat
			local coins = hud:FindFirstChild("Coins", true)
			if coins and coins.Text == "Coins 50" then return coins.Text end
			task.wait(0.1)
		until os.clock() >= deadline
		error("The synced HUD did not show 50 coins")
	`, { timeoutS: 22 }));

	await game.step("viewport-draws", () => game.screenshot("boot"));
};

export default boot;
