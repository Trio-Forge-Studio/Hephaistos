--!strict

local HttpService = game:GetService("HttpService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local StarterPlayer = game:GetService("StarterPlayer")

local VICTIM = 41
local RAIDER = 93
local CHECKPOINT = "E7Checkpoint"

type Context = {
	FireEvent: (Instance, string, ...unknown) -> (),
}
type Slot = { at: "slot", nest: number, slot: number }
type Carry = {
	at: "carried",
	by: string,
	origin: { kind: "hatchery" } | { kind: "raid", home: Slot },
}
type Egg = { id: number, kind: string, location: Slot | Carry }
type Owner = { kind: "player", id: string, coins: number, lockUntil: number, lockReadyAt: number }
type Nest = { id: number, owner: Owner }
type Stock = { kind: "empty", restockAt: number } | { kind: "offer", egg: string }
type World = {
	stalls: { { id: number, stock: Stock } },
	nextIncomeAt: number,
}
type Step =
	"joined" | "bought" | "victim-deposited" | "locked" | "locked-steal-rejected"
	| "unlocked" | "stolen" | "raid-deposited" | "sold"

local function waitFor<T>(check: () -> T?, label: string, seconds: number?): T
	local deadline = time() + (seconds or 2)
	repeat
		local value = check()
		if value then return value end
		task.wait()
	until time() >= deadline
	error(`Timed out waiting for {label}`)
end

local function child(parent: Instance, name: string): Instance
	return assert(parent:WaitForChild(name, 2), `Missing {parent.Name}.{name}`)
end

local function move(player: Player, position: Vector3): BasePart
	local character = assert(player.Character, `Missing character for {player.UserId}`)
	local root = child(character, "HumanoidRootPart")
	assert(root:IsA("BasePart"))
	root.Anchored = true
	character:PivotTo(CFrame.new(position))
	return root
end

local function raisePrompt(context: Context, part: BasePart, action: string, player: Player, enabled: boolean): ()
	local prompt = child(part, action)
	assert(prompt:IsA("ProximityPrompt") and prompt.Enabled == enabled, `Unexpected {action} prompt state`)
	local root = move(player, part.Position + Vector3.new(0, 3, 0))
	assert((root.Position - part.Position).Magnitude <= prompt.MaxActivationDistance, `Outside {action} range`)
	local actor: Player? = nil
	local connection = prompt.Triggered:Once(function(who: Player)
		actor = who
	end)
	context.FireEvent(prompt, "Triggered", player)
	waitFor(function(): boolean
		return actor == player
	end, `server {action}.Triggered for player {player.UserId}`)
	connection:Disconnect()
end

local function same(actual: unknown, expected: unknown): boolean
	if actual == expected then return true end
	if typeof(actual) ~= "table" or typeof(expected) ~= "table" then return false end
	for key, value in expected do
		if not same(actual[key], value) then return false end
	end
	for key in actual do
		if expected[key] == nil then return false end
	end
	return true
end

local function server(context: Context): ()
	local bridge = Instance.new("RemoteEvent")
	bridge.Name = CHECKPOINT
	bridge.Parent = ReplicatedStorage

	local scripts = ServerScriptService.TS
	local entry = scripts.main
	assert(entry:IsA("Script"))
	entry.Enabled = false
	entry.Enabled = true

	local scene = child(workspace, "NestRaidWorld")
	local world: (() -> World) & ((World) -> ()) = require(scripts.store).world
	local worldQuery = require(ReplicatedStorage.TS.world)
	local ids = { victim = worldQuery.playerId(VICTIM), raider = worldQuery.playerId(RAIDER) }
	local victim = waitFor(function(): Player? return Players:GetPlayerByUserId(VICTIM) end, "victim")
	local raider = waitFor(function(): Player? return Players:GetPlayerByUserId(RAIDER) end, "raider")
	local victimNest: Nest = waitFor(function(): Nest? return worldQuery.nestFor(world(), ids.victim) end, "victim's nest")
	local raiderNest: Nest = waitFor(function(): Nest? return worldQuery.nestFor(world(), ids.raider) end, "raider's nest")
	local victimHome = child(scene, `Nest{victimNest.id}`)
	local raiderHome = child(scene, `Nest{raiderNest.id}`)

	local function coins(nest: Nest): number
		local current: Nest = assert(worldQuery.nestFor(world(), nest.owner.id))
		return current.owner.coins
	end

	local function slotEgg(nest: Nest): Egg?
		return worldQuery.eggAt(world(), nest.id, 1)
	end

	local function victimLocked(): boolean
		local current: Nest = assert(worldQuery.nestFor(world(), ids.victim))
		return current.owner.lockUntil > 0
	end

	local steps: { Step } = {}
	local pending: Step? = nil
	local replies: { [number]: { string } } = {}
	bridge.OnServerEvent:Connect(function(player: Player, step: Step, toasts: { string })
		local id = player.UserId
		assert(id == VICTIM or id == RAIDER, `Unexpected E7 player {id}`)
		assert(step == pending and replies[id] == nil, `Unexpected {step} reply from {id}`)
		replies[id] = toasts
	end)

	local function checkpoint(step: Step): ()
		table.clear(replies)
		pending = step
		bridge:FireAllClients(step, world())
		waitFor(function(): boolean
			return replies[VICTIM] ~= nil and replies[RAIDER] ~= nil
		end, `{step} world checks from both clients`)
		pending = nil
		table.insert(steps, step)
		print(`@e7 step {step}: both clients matched the server world`)
	end

	assert(victimNest.id ~= raiderNest.id and coins(victimNest) == 50 and coins(raiderNest) == 50)
	assert(slotEgg(victimNest) == nil and slotEgg(raiderNest) == nil, "Both player nests must start empty")
	checkpoint("joined")

	local stocked = table.clone(world())
	stocked.stalls = table.clone(stocked.stalls)
	stocked.stalls[2] = { id = 2, stock = { kind = "offer", egg = "plain" } }
	world(stocked)
	local stall = child(scene, "Stall2")
	assert(stall:IsA("BasePart"))
	raisePrompt(context, stall, "Buy", victim, true)
	local bought: Egg = waitFor(function(): Egg?
		return worldQuery.carriedBy(world(), ids.victim)
	end, "victim carrying the purchased egg")
	assert(bought.kind == "plain" and bought.location.at == "carried" and bought.location.origin.kind == "hatchery")
	assert(coins(victimNest) == 25 and coins(raiderNest) == 50 and world().stalls[2].stock.kind == "empty", "Purchase changed the wrong wallet or stall")
	checkpoint("bought")

	local victimCentre = child(victimHome, "Center")
	assert(victimCentre:IsA("BasePart"))
	move(victim, victimCentre.Position + Vector3.new(0, 4, 0))
	local deposited = waitFor(function(): Egg? return slotEgg(victimNest) end, "victim's deposit")
	assert(deposited.id == bought.id and worldQuery.carriedBy(world(), ids.victim) == nil, "Victim did not deposit the bought egg")
	checkpoint("victim-deposited")

	waitFor(victimLocked, "victim's Lock message")
	local locked: Nest = assert(worldQuery.nestFor(world(), ids.victim))
	local other: Nest = assert(worldQuery.nestFor(world(), ids.raider))
	assert(locked.owner.lockUntil > workspace:GetServerTimeNow() and locked.owner.lockReadyAt - locked.owner.lockUntil == 40)
	assert(other.owner.lockUntil == 0 and other.owner.lockReadyAt == 0, "Victim's Lock message affected the raider")
	checkpoint("locked")

	local part = child(child(victimHome, "Slot1"), `Egg{bought.id}`)
	assert(part:IsA("BasePart"))
	raisePrompt(context, part, "Steal", raider, false)
	local stillThere = slotEgg(victimNest)
	assert(stillThere and stillThere.id == bought.id and worldQuery.carriedBy(world(), ids.raider) == nil, "Raider took the locked egg")
	checkpoint("locked-steal-rejected")

	waitFor(function(): boolean return not victimLocked() end, "victim's lock to expire", 22)
	checkpoint("unlocked")

	raisePrompt(context, part, "Steal", raider, true)
	local stolen: Egg = waitFor(function(): Egg?
		return worldQuery.carriedBy(world(), ids.raider)
	end, "raider carrying the stolen egg")
	local location = stolen.location
	assert(stolen.id == bought.id and slotEgg(victimNest) == nil, "Raider did not take the victim's egg")
	assert(location.at == "carried" and location.origin.kind == "raid"
		and location.origin.home.nest == victimNest.id and location.origin.home.slot == 1, "Raid recorded the wrong source slot")
	checkpoint("stolen")

	waitFor(function(): boolean
		return world().nextIncomeAt - workspace:GetServerTimeNow() > 0.4
	end, "time before the next income payment")

	local raiderCentre = child(raiderHome, "Center")
	assert(raiderCentre:IsA("BasePart"))
	move(raider, raiderCentre.Position + Vector3.new(0, 4, 0))
	local secured = waitFor(function(): Egg? return slotEgg(raiderNest) end, "raider's deposit")
	assert(secured.id == bought.id and worldQuery.carriedBy(world(), ids.raider) == nil, "Raider did not deposit the stolen egg")
	local victimBefore = coins(victimNest)
	local raiderBefore = coins(raiderNest)
	checkpoint("raid-deposited")

	waitFor(function(): boolean return slotEgg(raiderNest) == nil end, "raider's Sell message")
	local victimAfter = coins(victimNest)
	local raiderAfter = coins(raiderNest)
	assert(victimAfter == victimBefore and raiderAfter - raiderBefore == 12.5, "Sale changed the wrong wallet or paid the wrong price")
	checkpoint("sold")

	print("@e7 " .. HttpService:JSONEncode({
		steps = steps,
		victim = { userId = VICTIM, beforeSale = victimBefore, afterSale = victimAfter, toasts = replies[VICTIM] },
		raider = { userId = RAIDER, beforeSale = raiderBefore, afterSale = raiderAfter, toasts = replies[RAIDER] },
	}))
	print("@done")
end

local function client(context: Context): ()
	local player = assert(Players.LocalPlayer)
	local isRaider = player.UserId == RAIDER
	assert(isRaider or player.UserId == VICTIM, `Unexpected local player {player.UserId}`)
	local scripts = StarterPlayer.StarterPlayerScripts.TS:Clone()
	scripts.Parent = child(player, "PlayerScripts")
	local hud = child(child(player, "PlayerGui"), "NestRaid")
	local world: () -> unknown = require(scripts["nest-controller"]).world
	local network = require(ReplicatedStorage.TS.network)
	local toasts: { string } = {}
	network.network.client:on(network.Message.Toast, function(message: { text: string })
		table.insert(toasts, message.text)
	end)

	local panel = child(hud, "NestPanel")
	local row = child(panel, "Slot1")
	local badge = child(hud, "CarryBadge")
	local label = child(row, "Kind")
	assert(badge:IsA("Frame") and label:IsA("TextLabel"))
	local bridge = child(ReplicatedStorage, CHECKPOINT)
	assert(bridge:IsA("RemoteEvent"))

	local function activate(button: Instance): ()
		assert(button:IsA("TextButton") and button.Active, `{button.Name} is inactive for {player.UserId}`)
		context.FireEvent(button, "Activated", nil, 1)
	end

	bridge.OnClientEvent:Connect(function(step: Step, serverWorld: unknown)
		waitFor(function(): boolean
			return same(world(), serverWorld)
		end, `player {player.UserId}'s full synced world at {step}`)

		if step == "stolen" then
			assert(badge.Visible == isRaider, `Wrong carry badge visibility for {player.UserId}`)
			assert((label.Text == "Raid in progress") == not isRaider, `Wrong raid slot label for {player.UserId}`)
		elseif step == "victim-deposited" and not isRaider then
			activate(child(panel, "Lock"))
		elseif step == "raid-deposited" and isRaider then
			activate(child(row, "Sell1"))
		end
		bridge:FireServer(step, toasts)
	end)
end

return { Server = server, Client = client }
