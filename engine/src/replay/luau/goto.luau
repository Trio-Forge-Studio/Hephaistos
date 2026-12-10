--!strict
local function __hephRun(path: { string }, x: number, y: number, z: number): string
	local http = game:GetService("HttpService")
	local player = __hephPlayer()
	local character = if player then player.Character else nil
	if character == nil then
		return http:JSONEncode({ note = "The player character is missing." })
	end
	local position = __hephPosition(__hephResolve(path))
	if position == nil then
		return http:JSONEncode({ note = "The destination has no position: " .. table.concat(path, ".") })
	end
	character:PivotTo(CFrame.new(position + Vector3.new(x, y, z)))
	return http:JSONEncode({ ready = true })
end
