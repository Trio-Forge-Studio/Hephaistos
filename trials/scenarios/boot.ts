import type { Scenario } from "../play.ts";

/** Both sides run, and the client renders state received from the server. */
const boot: Scenario = async (game) => {
	await game.step("server-runs", () =>
		game.server('return #game:GetService("Players"):GetPlayers()', {
			waitUntil: '#game:GetService("Players"):GetPlayers() > 0',
			timeoutS: 30,
		}),
	);

	await game.step("client-renders-synced-coins", async () => {
		const reply = await game.client(`
			local gui = game:GetService("Players").LocalPlayer:FindFirstChild("PlayerGui")
			local hud = gui and gui:FindFirstChild("NestRaid")
			local coins = hud and hud:FindFirstChild("Coins", true)
			return coins and coins.Text
		`, {
			waitUntil: `(function()
				local gui = game:GetService("Players").LocalPlayer:FindFirstChild("PlayerGui")
				local hud = gui and gui:FindFirstChild("NestRaid")
				local coins = hud and hud:FindFirstChild("Coins", true)
				return coins and coins.Text == "Coins 50"
			end)()`,
			timeoutS: 30,
		});
		if (typeof reply !== "object" || reply === null || !("code_result" in reply) || reply.code_result !== "Coins 50") {
			throw new Error(`The synced HUD did not show 50 coins: ${JSON.stringify(reply)}`);
		}
		return reply;
	});

	await game.step("viewport-draws", () => game.screenshot("boot"));
};

export default boot;
