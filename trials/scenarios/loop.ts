import type { Game, Scenario } from "../play.ts";

const WAIT = `
	local function waitFor(check, label, timeout)
		local deadline = os.clock() + (timeout or 7)
		repeat
			local value = check()
			if value then return value end
			task.wait(0.05)
		until os.clock() >= deadline
		error("Timed out waiting for " .. label)
	end
	local function encode(value)
		return game:GetService("HttpService"):JSONEncode(value)
	end
`;

const SERVER = `
	local players = game:GetService("Players")
	local player = waitFor(function() return players:GetPlayers()[1] end, "player")
	local character = waitFor(function() return player.Character end, "character")
	local world = require(game:GetService("ServerScriptService").TS.store).world
	local ownerId = "player:" .. player.UserId
	local function home()
		for _, nest in world().nests do
			if nest.owner.id == ownerId then return nest end
		end
	end
	local nest = waitFor(home, "assigned nest")
	local scene = workspace:WaitForChild("NestRaidWorld", 5)
	assert(scene, "world did not build")
	local homeView = scene:WaitForChild("Nest" .. nest.id, 5)
	assert(homeView, "home nest did not build")
	local function inSlot(nestId, slot)
		for _, egg in world().eggs do
			local location = egg.location
			if location.at == "slot" and location.nest == nestId and location.slot == slot then return egg end
		end
	end
	local function carrying()
		for _, egg in world().eggs do
			if egg.location.at == "carried" and egg.location.by == ownerId then return egg end
		end
	end
`;

const CLIENT = `
	local player = game:GetService("Players").LocalPlayer
	local scripts = player:WaitForChild("PlayerScripts", 5)
	local state = require(scripts.TS["nest-controller"]).world
	local gui = player:WaitForChild("PlayerGui", 5)
	local hud = gui:WaitForChild("NestRaid", 5)
	assert(hud, "HUD did not mount")
	local scene = workspace:WaitForChild("NestRaidWorld", 5)
	assert(scene, "world did not replicate")
	local function home()
		local value = state()
		if not value then return nil end
		for _, nest in value.nests do
			if nest.owner.id == "player:" .. player.UserId then return nest end
		end
	end
`;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function observe(evaluate: Game["server"], code: string): Promise<Record<string, unknown>> {
	const reply = await evaluate(WAIT + code, { timeoutS: 18 });
	if (!isRecord(reply) || typeof reply.result !== "string") {
		throw new Error(`The runtime did not return a result: ${JSON.stringify(reply)}`);
	}
	const value: unknown = JSON.parse(reply.result);
	if (!isRecord(value)) throw new Error(`The runtime did not return an object: ${reply.result}`);
	return value;
}

function readServer(game: Game, code: string) {
	return observe(game.server, SERVER + code);
}

function readClient(game: Game, code: string) {
	return observe(game.client, CLIENT + code);
}

async function usePrompt(game: Game, target: string, verb: "Buy" | "Steal") {
	return readClient(game, `
		local part = waitFor(function() return ${target} end, "${verb} target")
		local prompt = part:WaitForChild("${verb}", 5)
		assert(prompt, "Missing ${verb} prompt")
		waitFor(function()
			local root = player.Character and player.Character:FindFirstChild("HumanoidRootPart")
			return prompt.Enabled and root and (root.Position - part.Position).Magnitude < prompt.MaxActivationDistance
		end, "character in prompt range")
		local camera = workspace.CurrentCamera
		camera.CameraType = Enum.CameraType.Scriptable
		camera.CFrame = CFrame.lookAt(part.Position + Vector3.new(0, 9, 14), part.Position)
		task.wait(0.7)
		prompt:InputHoldBegin()
		task.wait(prompt.HoldDuration + 0.2)
		if prompt.Parent then prompt:InputHoldEnd() end
		return encode({prompt = "${verb}"})
	`);
}

async function frameNest(game: Game) {
	await readClient(game, `
		local id = waitFor(home, "synced nest").id
		local center = scene["Nest" .. id].Center.Position
		local camera = workspace.CurrentCamera
		camera.CameraType = Enum.CameraType.Scriptable
		camera.CFrame = CFrame.lookAt(center + center.Unit * 24 + Vector3.new(0, 22, 0), center * 0.82)
		return encode({nest = id})
	`);
}

async function clickOrSend(game: Game, action: "Lock" | "Sell") {
	const buttonName = action === "Lock" ? "Lock" : "Sell1";
	const accepted = action === "Lock" ? "home().owner.lockUntil > 0" : "not inSlot(nest.id, 1)";
	const point = await readClient(game, `
		local button = hud.NestPanel:FindFirstChild("${buttonName}", true)
		assert(button and button:IsA("GuiButton"), "Missing ${buttonName} button")
		waitFor(function() return button.Active and button.AbsoluteSize.X > 0 end, "active ${buttonName} button")
		local inset = game:GetService("GuiService"):GetGuiInset()
		local center = button.AbsolutePosition + inset + button.AbsoluteSize / 2
		return encode({x = math.floor(center.X), y = math.floor(center.Y)})
	`);
	if (typeof point.x !== "number" || typeof point.y !== "number") throw new Error("Missing button coordinates");
	const mouse = await game.tool("simulate_mouse_input", { action: "click", x: point.x, y: point.y, target: "client-1" });
	const outcome = await readServer(game, `
		local deadline = os.clock() + 1
		while not (${accepted}) and os.clock() < deadline do task.wait(0.05) end
		return encode({accepted = (${accepted})})
	`);
	if (outcome.accepted === true) return { input: "mouse", mouse: mouse.json ?? mouse.text };

	const payload = action === "Lock" ? "{ lock = true }" : "{ slot = 1 }";
	await readClient(game, `
		local messages = require(game:GetService("ReplicatedStorage").TS.network)
		messages.network.server:emit(messages.Message.${action}, ${payload})
		return encode({sent = true})
	`);
	return { input: "Tether fallback", mouse: mouse.json ?? mouse.text };
}

const loop: Scenario = async (game) => {
	await game.step("join-with-50-coins", () => readServer(game, `
		assert(nest.id == 3, "the first player did not get nest 3")
		assert(nest.owner.coins == 50, "starting wallet is not 50")
		assert(inSlot(1, 1).kind == "plain" and inSlot(1, 2).kind == "plain" and inSlot(1, 3).kind == "speckled")
		return encode({nest = nest.id, coins = nest.owner.coins})
	`));

	await game.step("buy-plain-egg", async () => {
		await readServer(game, `
			local state = table.clone(world())
			state.stalls = table.clone(state.stalls)
			state.stalls[2] = { id = 2, stock = { kind = "offer", egg = "plain" } }
			world(state)
			character:PivotTo(CFrame.new(scene.Stall2.Position + Vector3.new(0, 3, 5)))
			return encode({stall = 2})
		`);
		await usePrompt(game, "scene.Stall2", "Buy");
		return readServer(game, `
			local egg = waitFor(carrying, "purchased egg")
			local humanoid = character:WaitForChild("Humanoid")
			waitFor(function() return humanoid.WalkSpeed == 11 end, "carry speed")
			assert(egg.kind == "plain" and egg.location.origin.kind == "hatchery")
			assert(home().owner.coins == 25, "purchase did not charge 25 coins")
			assert(world().stalls[2].stock.kind == "empty", "purchased stall did not empty")
			assert(character.Head:FindFirstChild("Egg" .. egg.id), "carry model is missing")
			return encode({id = egg.id, kind = egg.kind, coins = home().owner.coins, speed = humanoid.WalkSpeed})
		`);
	});

	await game.step("carry-badge", () => readClient(game, `
		waitFor(function() return hud.CarryBadge.Visible end, "carry badge")
		return encode({visible = hud.CarryBadge.Visible})
	`));

	await game.step("deposit-in-first-slot", async () => {
		const deposited = await readServer(game, `
			character:PivotTo(CFrame.new(homeView.Center.Position + Vector3.new(0, 4, 0)))
			local egg = waitFor(function() return inSlot(nest.id, 1) end, "first deposited egg")
			waitFor(function() return character.Humanoid.WalkSpeed == 16 end, "walk speed")
			assert(egg.kind == "plain" and not carrying(), "egg did not move to slot 1")
			assert(homeView.Slot1:FindFirstChild("Egg" .. egg.id), "deposited model is missing")
			return encode({slot = 1, kind = egg.kind, speed = character.Humanoid.WalkSpeed})
		`);
		await frameNest(game);
		return deposited;
	});
	await game.step("capture-deposit", () => game.screenshot("deposit"));

	await game.step("earn-egg-income", () => readServer(game, `
		local before = home().owner.coins
		local after = waitFor(function()
			local coins = home().owner.coins
			if coins >= before + 3 then return coins end
		end, "three income ticks")
		assert(after - before == 3, "plain egg did not pay one coin per second")
		return encode({before = before, after = after})
	`));

	await game.step("steal-from-bot", async () => {
		await readServer(game, `
			local part = scene.Nest1.Slot1.Egg1
			assert(part.Steal.HoldDuration == 1, "steal prompt must take one second")
			character:PivotTo(CFrame.new(part.Position + Vector3.new(0, 3, 4)))
			return encode({egg = 1})
		`);
		await usePrompt(game, 'scene.Nest1.Slot1:FindFirstChild("Egg1")', "Steal");
		return readServer(game, `
			local egg = waitFor(carrying, "stolen egg")
			assert(egg.id == 1 and egg.location.origin.kind == "raid" and egg.location.origin.home.nest == 1)
			assert(not inSlot(1, 1), "egg is still in the bot slot")
			return encode({egg = egg.id, from = 1})
		`);
	});

	await game.step("complete-the-raid", async () => {
		const deposited = await readServer(game, `
			character:PivotTo(CFrame.new(homeView.Center.Position + Vector3.new(0, 4, 0)))
			local egg = waitFor(function() return inSlot(nest.id, 2) end, "stolen egg in slot 2")
			assert(egg.id == 1 and not carrying(), "stolen egg did not move to slot 2")
			return encode({egg = egg.id, slot = 2})
		`);
		const toast = await readClient(game, `
			local toast = waitFor(function() return hud.Toasts:FindFirstChild("Toast", true) end, "raid toast")
			assert(toast.Text == "Raid complete. Plain egg secured!")
			return encode({text = toast.Text})
		`);
		await frameNest(game);
		return { ...deposited, toast: toast.text };
	});

	await game.step("lock-nest", async () => {
		const input = await clickOrSend(game, "Lock");
		const locked = await readServer(game, `
			local owner = waitFor(function()
				local owner = home().owner
				if owner.lockUntil > workspace:GetServerTimeNow() then return owner end
			end, "server lock")
			assert(owner.lockReadyAt - owner.lockUntil == 40, "incorrect lock duration or cooldown")
			assert(homeView.LockDome.Transparency < 1, "lock dome is invisible")
			return encode({lockUntil = owner.lockUntil, lockReadyAt = owner.lockReadyAt})
		`);
		const synced = await readClient(game, `
			local owner = waitFor(function()
				local value = home()
				if value and value.owner.lockUntil > workspace:GetServerTimeNow() then return value.owner end
			end, "client lock")
			waitFor(function() return string.find(hud.NestPanel.Lock.LockStatus.Text, "Locked", 1, true) end, "lock label")
			return encode({lockUntil = owner.lockUntil, lockReadyAt = owner.lockReadyAt})
		`);
		if (synced.lockUntil !== locked.lockUntil || synced.lockReadyAt !== locked.lockReadyAt) {
			throw new Error("The client lock timestamps differ from the server timestamps");
		}
		return { ...locked, ...input };
	});

	await game.step("sell-for-half-price", async () => {
		const before = await readServer(game, `
			assert(inSlot(nest.id, 1) and inSlot(nest.id, 2))
			return encode({coins = home().owner.coins, tick = world().nextIncomeAt})
		`);
		const input = await clickOrSend(game, "Sell");
		const after = await readServer(game, `
			waitFor(function() return not inSlot(nest.id, 1) end, "sold egg to leave slot 1")
			assert(inSlot(nest.id, 2).id == 1, "the second slot changed during the sale")
			return encode({coins = home().owner.coins, tick = world().nextIncomeAt})
		`);
		if (typeof before.coins !== "number" || typeof after.coins !== "number" ||
			typeof before.tick !== "number" || typeof after.tick !== "number") throw new Error("Missing wallet data");
		const incomeTicks = after.tick - before.tick;
		const gain = after.coins - before.coins;
		const halfPrice = 12.5;
		if (gain % 1 !== 0.5 || gain < halfPrice + incomeTicks || gain > halfPrice + incomeTicks * 2) {
			throw new Error(`Expected the half-price refund plus income, got ${gain} coins across ${incomeTicks} income ticks`);
		}
		return { before: before.coins, after: after.coins, halfPrice, incomeTicks, ...input };
	});

	await game.step("hud-matches-server-wallet", async () => {
		for (let attempt = 0; attempt < 4; attempt++) {
			const shown = await readClient(game, `
				local coins = hud.Wallet.Coins
				local amount = waitFor(function()
					local nest = home()
					if nest and coins.Text == "Coins " .. nest.owner.coins and hud.Wallet.Income.Text == "+1 coins / sec" then
						return nest.owner.coins
					end
				end, "settled coin spring")
				return encode({coins = amount, text = coins.Text, income = hud.Wallet.Income.Text})
			`);
			const server = await readServer(game, "return encode({coins = home().owner.coins})");
			if (shown.coins === server.coins) return shown;
		}
		throw new Error("The settled HUD and the server wallet did not agree");
	});
	await game.step("capture-end", () => game.screenshot("end"));
};

export default loop;
