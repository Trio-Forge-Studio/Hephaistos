--!strict
local function __hephRun(path: { string }, remaining: number): string
	local http = game:GetService("HttpService")
	local prompt = __hephResolve(path)
	local player = __hephPlayer()
	local character = if player then player.Character else nil
	local root = if character then character:FindFirstChild("HumanoidRootPart") else nil
	if prompt == nil or not prompt:IsA("ProximityPrompt") or not prompt.Enabled then
		return http:JSONEncode({ note = "The proximity prompt is missing or disabled: " .. table.concat(path, ".") })
	end
	local position = __hephPosition(prompt.Parent)
	if position == nil or root == nil or not root:IsA("BasePart")
		or (root.Position - position).Magnitude > prompt.MaxActivationDistance
	then
		return http:JSONEncode({ note = "The character is outside the proximity prompt's activation range." })
	end
	local hold = prompt.HoldDuration + 0.2
	local settle = 0.7
	if hold + settle >= remaining then
		return http:JSONEncode({ note = "The proximity prompt needs " .. (hold + settle) .. " seconds to finish." })
	end
	local camera = workspace.CurrentCamera
	if camera == nil then
		return http:JSONEncode({ note = "The client camera is missing." })
	end
	local previousType, previousFrame = camera.CameraType, camera.CFrame
	camera.CameraType = Enum.CameraType.Scriptable
	camera.CFrame = CFrame.lookAt(position + Vector3.new(0, 9, 14), position)
	task.wait(settle)
	if prompt.Parent == nil or not prompt.Enabled then
		camera.CFrame, camera.CameraType = previousFrame, previousType
		return http:JSONEncode({ note = "The proximity prompt disappeared or became disabled." })
	end
	prompt:InputHoldBegin()
	task.wait(hold)
	if prompt.Parent then
		prompt:InputHoldEnd()
	end
	camera.CFrame, camera.CameraType = previousFrame, previousType
	return http:JSONEncode({ ready = true })
end
