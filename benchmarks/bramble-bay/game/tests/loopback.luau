--!strict
local Players = game:GetService("Players")
local Storage = game:GetService("ReplicatedStorage")
local A, B = 41, 93

local function untilTrue(predicate: () -> boolean, label: string)
	local timeout = time() + 4
	repeat
		if predicate() then return end
		task.wait()
	until time() >= timeout
	error("Timed out waiting for " .. label)
end

local function move(player: Player, x: number, z: number)
	local character = assert(player.Character)
	local root = assert(character:FindFirstChild("HumanoidRootPart"))
	assert(root:IsA("BasePart"))
	root.Anchored = true
	root.CFrame = CFrame.new(x, 36, z)
end

local function server()
	local probe = Instance.new("RemoteEvent")
	probe.Name = "Loopback"
	probe.Parent = Storage
	local ready: { [number]: boolean } = {}
	local observed: { [number]: number } = {}
	probe.OnServerEvent:Connect(function(player, action, score)
		if action == "boot" then ready[player.UserId] = true end
		if action == "score" then observed[player.UserId] = score end
	end)

	local main = game:GetService("ServerScriptService").TS.main
	main.Enabled = false
	main.Enabled = true
	untilTrue(function() return ready[A] and ready[B] end, "both clients")
	local first = assert(Players:GetPlayerByUserId(A))
	local second = assert(Players:GetPlayerByUserId(B))
	move(first, -2, 17)
	move(second, 2, 17)
	assert(first:GetAttribute("Trust") == 0 and second:GetAttribute("Trust") == 0)

	local function send(player: Player, sequence: number, aim: string)
		probe:FireClient(player, aim, sequence)
	end

	send(first, 1, "invalid")
	send(second, 1, "miss")
	untilTrue(function() return second:GetAttribute("LastResult") == "Miss" end, "a miss")
	assert(first:GetAttribute("Throws") == 0 and second:GetAttribute("Streak") == 0)
	send(first, 1, "hit")
	send(first, 2, "hit")
	untilTrue(function() return first:GetAttribute("Catches") == 1 end, "first catch")
	assert(first:GetAttribute("Throws") == 1 and first:GetAttribute("Trust") == 2, "double throw")
	send(second, 2, "touch")
	untilTrue(function() return second:GetAttribute("Catches") == 1 end, "second player's catch")

	send(first, 1, "hit")
	task.wait(0.15)
	assert(first:GetAttribute("Throws") == 1, "accepted a replayed sequence")
	for sequence = 2, 3 do
		send(first, sequence, "hit")
		untilTrue(function() return first:GetAttribute("Catches") == sequence end, "pier catch")
		task.wait(0.18)
	end
	assert(first:GetAttribute("Charges") == 3 and first:GetAttribute("Trust") == 8)
	move(first, 32, -6)
	move(second, 32, -6)
	untilTrue(function() return first:GetAttribute("Carrying") == true end, "egg pickup")
	assert(second:GetAttribute("Carrying") == false)
	send(second, 3, "hit")
	move(first, 24, 13)
	untilTrue(function() return first:GetAttribute("Crossed") == true end, "return route")
	move(first, 0, 17)
	untilTrue(function() return first:GetAttribute("Eggs") == 1 end, "bank")
	local banked = 8 + require(Storage.TS.config).config.eggTrust
	assert(first:GetAttribute("Trust") == banked and first:GetAttribute("LastResult") == "Banked")
	assert(second:GetAttribute("Trust") == 2 and second:GetAttribute("Throws") == 2, "throw away from pier")
	assert(second:GetAttribute("Eggs") == 0 and second:GetAttribute("Charges") == 1, "shared rewards")
	probe:FireAllClients("verify")
	untilTrue(function() return observed[A] == banked and observed[B] == 2 end, "independent score displays")
	print("BRAMBLE_BAY_LOOPBACK_OK")
	print("@done")
end

local function client(context)
	local player = Players.LocalPlayer
	local scripts = game:GetService("StarterPlayer").StarterPlayerScripts.TS:Clone()
	scripts.Parent = player:WaitForChild("PlayerScripts")
	local probe = Storage:WaitForChild("Loopback")
	local remote = Storage:WaitForChild("BrambleThrow")
	assert(probe:IsA("RemoteEvent") and remote:IsA("RemoteEvent"))
	local bay = workspace:WaitForChild("BrambleBay")
	local motion = require(Storage.TS.motion)
	local config = require(Storage.TS.config).config
	local hud = player:WaitForChild("PlayerGui"):WaitForChild("BrambleBay"):WaitForChild("Hud")
	local trust = hud:WaitForChild("Trust")
	assert(trust:IsA("TextLabel"))
	untilTrue(function()
		return player.Character ~= nil and player.Character:FindFirstChild("HumanoidRootPart") ~= nil and trust.Text == "0 / 24"
	end, "spawn and HUD")
	local flights = 0
	remote.OnClientEvent:Connect(function() flights += 1 end)
	probe.OnClientEvent:Connect(function(action: string, sequence: number)
		if action == "verify" then
			local score = player:GetAttribute("Trust")
			untilTrue(function() return trust.Text == `{score} / 24` end, "HUD trust score")
			assert(flights == 5, "unexpected accepted flight count")
			local buddy = workspace.BrambleEffects:FindFirstChild("Pip")
			assert((buddy ~= nil) == (player.UserId == A), "hatched companion belongs to the wrong player")
			probe:FireServer("score", score)
		elseif action == "invalid" then
			remote:FireServer(sequence, "not a vector")
		elseif action == "miss" or action == "touch" then
			local elapsed = workspace:GetServerTimeNow() - bay:GetAttribute("TideEpoch")
			local aim = motion.targetAt(elapsed + config.flightSeconds)
			if action == "miss" then aim = Vector3.new(-10, aim.Y, aim.Z) end
			local pixel, inView = workspace.CurrentCamera:WorldToScreenPoint(aim)
			assert(inView, "target outside the pier camera")
			-- ree can fire touch signals but cannot create InputObject. A part supplies its Position.
			local input = Instance.new("Part")
			input.Position = pixel
			local service = game:GetService("UserInputService")
			context.FireEvent(service, "TouchStarted", input, false)
			untilTrue(function() return workspace.BrambleEffects.Guide.Transparency < 1 end, "aim preview")
			context.FireEvent(service, "TouchEnded", input, false)
			untilTrue(function() return player:GetAttribute("Throws") == sequence end, "touch release")
			input:Destroy()
		else
			local elapsed = workspace:GetServerTimeNow() - bay:GetAttribute("TideEpoch")
			remote:FireServer(sequence, motion.targetAt(elapsed + config.flightSeconds))
		end
	end)
	probe:FireServer("boot")
end

return { Server = server, Client = client }
