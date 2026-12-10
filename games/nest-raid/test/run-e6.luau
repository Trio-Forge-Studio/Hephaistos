--!strict

local HttpService = game:GetService("HttpService")
local Players = game:GetService("Players")
local RunService = game:GetService("RunService")
local ServerScriptService = game:GetService("ServerScriptService")

type Context = {
	Join: ({ identity: { userId: number } }) -> Player,
	Leave: (Player) -> (),
	FireEvent: (Instance, string, Instance) -> (),
	ReadSource: (LuaSourceContainer) -> string,
	StandIn: (ModuleScript, string) -> (),
}

type Nest = { id: number, owner: { coins: number } }
type Egg = { id: number, kind: string }
type Snapshot = { coins: number, eggs: { [string]: string } }
type Leave = { events: { string }, inPlayersAtCharacterRemoving: boolean? }

local function waitFor<T>(check: () -> T?, label: string): T
	local deadline = os.clock() + 4
	repeat
		local value = check()
		if value ~= nil then
			return value
		end
		task.wait()
	until os.clock() >= deadline
	error(`Timed out waiting for {label}`)
end

local function child(parent: Instance, name: string): Instance
	return assert(parent:FindFirstChild(name), `Missing {name} under {parent:GetFullName()}`)
end

return function(context: Context): ()
	assert(RunService:IsServer() and not RunService:IsStudio(), "E6 needs a non-Studio server context")

	local server = child(ServerScriptService, "TS")
	local main = child(server, "main")
	assert(main:IsA("Script"))
	local boot = Instance.new("ModuleScript")
	boot.Name = "E6Server"
	boot.Parent = ServerScriptService
	context.StandIn(boot, context.ReadSource(main) .. "\nreturn true")
	require(boot)

	local store = child(server, "store")
	assert(store:IsA("ModuleScript"))
	local world = require(store).world
	local shared = child(game:GetService("ReplicatedStorage"), "TS")
	local worldModule = child(shared, "world")
	assert(worldModule:IsA("ModuleScript"))
	local sharedWorld = require(worldModule)

	local function home(player: Player): Nest?
		return sharedWorld.nestFor(world(), sharedWorld.playerId(player.UserId))
	end

	local function carried(player: Player): Egg?
		return sharedWorld.carriedBy(world(), sharedWorld.playerId(player.UserId))
	end

	local scene = waitFor(function(): Instance?
		return workspace:FindFirstChild("NestRaidWorld")
	end, "game world")

	local function join(userId: number): (Player, Nest)
		local player = context.Join({ identity = { userId = userId } })
		assert(player.UserId == userId, "ree joined a different user")
		return player, waitFor(function(): Nest?
			return home(player)
		end, `nest for {userId}`)
	end

	local function leave(player: Player): Leave
		local record: Leave = { events = {} }
		local characterRemoving = player.CharacterRemoving:Connect(function()
			table.insert(record.events, "CharacterRemoving")
			record.inPlayersAtCharacterRemoving = player.Parent == Players
		end)
		local playerRemoving = Players.PlayerRemoving:Connect(function(leaving)
			if leaving == player then
				table.insert(record.events, "PlayerRemoving")
			end
		end)
		context.Leave(player)
		waitFor(function(): boolean?
			return if player.Parent == nil and home(player) == nil then true else nil
		end, `departure of {player.UserId}`)
		characterRemoving:Disconnect()
		playerRemoving:Disconnect()
		return record
	end

	local function rejoin(player: Player): (Player, Nest, Leave)
		local record = leave(player)
		local returning, nest = join(player.UserId)
		assert(returning ~= player, "ree reused the departed Player instance")
		return returning, nest, record
	end

	local function snapshot(nest: Nest): Snapshot
		local eggs: { [string]: string } = {}
		for _, egg in world().eggs do
			local location = egg.location
			if location.at == "slot" and location.nest == nest.id then
				eggs[tostring(location.slot)] = egg.kind
			end
		end
		return { coins = nest.owner.coins, eggs = eggs }
	end

	local function root(player: Player): BasePart
		return waitFor(function(): BasePart?
			local character = player.Character
			local part = if character then character:FindFirstChild("HumanoidRootPart") else nil
			return if part and part:IsA("BasePart") then part else nil
		end, `character of {player.UserId}`)
	end

	local function prompt(player: Player, target: Instance, name: string): ()
		assert(target:IsA("BasePart"))
		local action = child(target, name)
		assert(action:IsA("ProximityPrompt") and action.Enabled, `Inactive {name} prompt`)
		root(player).CFrame = CFrame.new(target.Position + Vector3.new(0, 3, 0))
		context.FireEvent(action, "Triggered", player)
	end

	local function newPlayer(userId: number): Player
		local player, nest = join(userId)
		local initial = snapshot(nest)
		assert(initial.coins == 50 and next(initial.eggs) == nil, "First join needs a new save")
		return player
	end

	local function buy(player: Player): Egg
		local state = table.clone(world())
		state.stalls = table.clone(state.stalls)
		state.stalls[2] = { id = 2, stock = { kind = "offer", egg = "plain" } }
		world(state)
		prompt(player, child(scene, "Stall2"), "Buy")
		return waitFor(function(): Egg?
			return carried(player)
		end, `purchase by {player.UserId}`)
	end

	local function deposit(player: Player): (Nest, Egg)
		local nest = assert(home(player))
		local view = child(scene, `Nest{nest.id}`)
		local center = child(view, "Center")
		assert(center:IsA("BasePart"))
		root(player).CFrame = CFrame.new(center.Position + Vector3.new(0, 3, 0))
		local egg = waitFor(function(): Egg?
			return sharedWorld.eggAt(world(), nest.id, 1)
		end, `egg in slot 1 of nest {nest.id}`)
		return assert(home(player)), egg
	end

	local owner = newPlayer(601)
	buy(owner)
	deposit(owner)
	local earned = waitFor(function(): Nest?
		local nest = assert(home(owner))
		return if nest.owner.coins > 25 then nest else nil
	end, "income from the placed egg")
	local placedBefore = snapshot(earned)
	local returningOwner, placedNest, placedLeave = rejoin(owner)
	local placedAfter = snapshot(placedNest)
	leave(returningOwner)

	local buyer = newPlayer(602)
	buy(buyer)
	deposit(buyer)
	local beforePurchase = assert(home(buyer)).owner.coins
	local bought = buy(buyer)
	local boughtBefore = snapshot(assert(home(buyer)))
	local returningBuyer, boughtNest, boughtLeave = rejoin(buyer)
	local boughtAfter = snapshot(boughtNest)
	leave(returningBuyer)

	local victim = newPlayer(603)
	local raider = newPlayer(604)
	buy(victim)
	local targetNest, targetEgg = deposit(victim)
	local slot = child(child(scene, `Nest{targetNest.id}`), "Slot1")
	prompt(raider, child(slot, `Egg{targetEgg.id}`), "Steal")
	local stolen = waitFor(function(): Egg?
		return carried(raider)
	end, "egg carried by the raider")
	assert(stolen.id == targetEgg.id, "The raider took a different egg")
	local raidBefore = snapshot(assert(home(victim)))
	assert(next(raidBefore.eggs) == nil, "The raided slot is still occupied")
	local returningVictim, raidNest, raidLeave = rejoin(victim)
	local raidAfter = snapshot(raidNest)
	local raiderAfter = snapshot(assert(home(raider)))
	local raiderStillCarrying = carried(raider) ~= nil
	leave(returningVictim)
	leave(raider)

	local early = newPlayer(605)
	buy(early)
	deposit(early)
	buy(early)
	local earlyBefore = snapshot(assert(home(early)))
	local inPlayersAtEarlyRemoval: boolean? = nil
	early.CharacterRemoving:Once(function()
		inPlayersAtEarlyRemoval = early.Parent == Players
	end)
	context.FireEvent(early, "CharacterRemoving", assert(early.Character))
	task.defer(coroutine.running())
	coroutine.yield()
	early:Destroy()
	waitFor(function(): boolean?
		return if early.Parent == nil and home(early) == nil then true else nil
	end, "departure of 605")
	local returningEarly, earlyNest = join(605)
	local earlyAfter = snapshot(earlyNest)
	leave(returningEarly)

	local respawner = newPlayer(606)
	buy(respawner)
	local firstCharacter = assert(respawner.Character)
	respawner:LoadCharacter()
	waitFor(function(): boolean?
		return if carried(respawner) == nil then true else nil
	end, "death of a player whose character was replaced")
	local respawnAfter = snapshot(assert(home(respawner)))
	local secondCharacter = respawner.Character
	local respawned = respawner.Parent == Players and secondCharacter ~= nil and secondCharacter ~= firstCharacter
	leave(respawner)

	print("@e6 " .. HttpService:JSONEncode({
		placed = { before = placedBefore, after = placedAfter, leave = placedLeave },
		bought = {
			coinsBeforePurchase = beforePurchase,
			carriedKind = bought.kind,
			before = boughtBefore,
			after = boughtAfter,
			leave = boughtLeave,
		},
		raid = {
			carriedKind = stolen.kind,
			before = raidBefore,
			after = raidAfter,
			raiderAfter = raiderAfter,
			raiderStillCarrying = raiderStillCarrying,
			leave = raidLeave,
		},
		early = { before = earlyBefore, after = earlyAfter, inPlayersAtRemoval = inPlayersAtEarlyRemoval },
		respawn = { after = respawnAfter, respawned = respawned },
	}))
	print("@done")
end
