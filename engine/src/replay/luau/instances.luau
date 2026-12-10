--!strict
local function __hephPlayer(): Player?
	local players = game:GetService("Players")
	return players.LocalPlayer or players:GetPlayers()[1]
end

local function __hephResolve(path: { string }): Instance?
	local current: Instance?
	if path[1] == "PlayerGui" or path[1] == "Character" then
		local player = __hephPlayer()
		if player == nil then
			return nil
		end
		current = if path[1] == "PlayerGui" then player:FindFirstChildOfClass("PlayerGui") else player.Character
	else
		current = game:FindFirstChild(path[1])
	end
	for index = 2, #path do
		if current == nil then
			return nil
		end
		current = current:FindFirstChild(path[index])
	end
	return current
end

local function __hephPosition(instance: Instance?): Vector3?
	if instance == nil then
		return nil
	elseif instance:IsA("BasePart") then
		return instance.Position
	elseif instance:IsA("Model") then
		return instance:GetPivot().Position
	elseif instance:IsA("Attachment") then
		return instance.WorldPosition
	end
	return nil
end
