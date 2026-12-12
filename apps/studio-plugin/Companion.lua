local Http = game:GetService("HttpService")
if not game:GetService("RunService"):IsEdit() then return end

local function query(request)
	local target = game
	for _, name in request.path do
		target = assert(target:FindFirstChild(name), "Missing child " .. name)
	end
	local children = {}
	for _, child in target:GetChildren() do
		table.insert(children, { name = child.Name, className = child.ClassName })
	end
	local properties = { Name = target.Name }
	for _, key in request.properties do
		local value = target[key]
		assert(typeof(value) ~= "function", "Expected a property")
		properties[key] = tostring(value)
	end
	return { name = target.Name, className = target.ClassName, children = children, properties = properties }
end

local function run(request)
	local module = Instance.new("ModuleScript")
	module.Name = "HephaistosRun"
	local ok, chunk = pcall(function()
		module.Source = "return function()\n" .. request.code .. "\nend"
		return require(module)
	end)
	module:Destroy()
	if not ok then error(chunk, 0) end
	local value = chunk()
	return { output = if type(value) == "table" then Http:JSONEncode(value) else tostring(value) }
end

local function logs(request)
	local history = game:GetService("LogService"):GetLogHistory()
	local entries = {}
	for i = math.max(1, #history - request.limit + 1), #history do
		local item = history[i]
		local message = item.message
		if #message > 2048 then
			message = string.sub(message, 1, utf8.offset(message, 0, 2049) - 1) .. "..."
		end
		table.insert(entries, { message = message, messageType = item.messageType.Name, timestamp = item.timestamp })
	end
	return entries
end

local function capture(request)
	local contentId
	game:GetService("CaptureService"):CaptureScreenshot(function(id)
		contentId = id
	end)
	while not contentId do
		assert(DateTime.now().UnixTimestampMillis < request.expiresAt - 1000, "CaptureService did not return a screenshot")
		task.wait()
	end
	local image = assert(game:GetService("AssetService"):CreateEditableImageAsync(Content.fromUri(contentId)), "Cannot read screenshot")
	local size = image.Size
	local ok, pixels = pcall(function()
		assert(size.X <= 4096 and size.Y <= 4096 and size.X * size.Y <= 4096 * 1024, "Viewport exceeds 4 megapixels")
		return image:ReadPixelsBuffer(Vector2.zero, size)
	end)
	image:Destroy()
	if not ok then error(pixels, 0) end
	return { width = size.X, height = size.Y, rgba = buffer.tostring(game:GetService("EncodingService"):Base64Encode(pixels)) }
end

local function screenshot(request)
	local ok, result = pcall(capture, request)
	if ok then return result end
	if DateTime.now().UnixTimestampMillis + 2000 >= request.expiresAt then error(result, 0) end
	return capture(request)
end

local pending
local function plainBlock(part)
	return part.ClassName == "Part" and part.Anchored and part.Shape == Enum.PartType.Block
		and not part.Locked and part.Archivable and not part.CustomPhysicalProperties
		and part.MaterialVariant == "" and part.CollisionGroup == "Default"
		and not part.Massless and part.RootPriority == 0
		and #part:GetChildren() == 0 and not next(part:GetAttributes()) and #part:GetTags() == 0
		and #part:GetJoints() == 0
end

local function capturePart(request)
	local folder = workspace:FindFirstChild("Map")
	assert(folder and folder:IsA("Folder"), "Missing Workspace.Map")
	local part = folder:FindFirstChild(request.name)
	assert(part and plainBlock(part), "Expected a plain anchored block")
	local values = {}
	for _, key in request.properties do
		values[key] = part[key]
	end
	pending = { nonce = request.nonce, folder = folder, part = part, name = part.Name, values = values }
	return query({ path = { "Workspace", "Map", part.Name }, properties = request.properties })
end

local function unchanged(snapshot)
	local part = snapshot.part
	if snapshot.folder ~= workspace:FindFirstChild("Map") or part.Parent ~= snapshot.folder
		or part.Name ~= snapshot.name or not plainBlock(part) then return false end
	for key, value in snapshot.values do
		if part[key] ~= value then return false end
	end
	return true
end

local function matches(snapshot, copy)
	if not plainBlock(copy) then return false end
	for key, value in snapshot.values do
		if key == "CFrame" then
			local delta = value:ToObjectSpace(copy.CFrame)
			local _, angle = delta:ToAxisAngle()
			if delta.Position.Magnitude > 0.001 or math.abs(angle) > 0.001 then return false end
		elseif key == "Color" then
			local color = copy.Color
			if math.max(math.abs(color.R-value.R), math.abs(color.G-value.G), math.abs(color.B-value.B)) > 1/255 then return false end
		elseif key == "Size" then
			if not copy.Size:FuzzyEq(value, 0.0001) then return false end
		elseif copy[key] ~= value then return false end
	end
	return true
end

local function confirmPart(request)
	local snapshot = pending
	if not snapshot or snapshot.nonce ~= request.nonce then return false end
	repeat
		if not unchanged(snapshot) or not game:GetService("RunService"):IsEdit() then return false end
		local copy
		for _, child in snapshot.folder:GetChildren() do
			if child ~= snapshot.part and string.lower(child.Name) == string.lower(snapshot.name) then
				if copy or child.Name ~= snapshot.name then return false end
				copy = child
			end
		end
		if not request.finish then return copy == nil end
		if copy and matches(snapshot, copy) then
			local history = game:GetService("ChangeHistoryService")
			local recording = history:TryBeginRecording("HephaistosMap", "Use synced " .. snapshot.name)
			if not recording then return false end
			snapshot.part.Parent = nil
			history:FinishRecording(recording, Enum.FinishRecordingOperation.Commit)
			pending = nil
			return true
		end
		task.wait(0.1)
	until DateTime.now().UnixTimestampMillis >= request.expiresAt - 1000
	return false
end

local operations = {
	query = query, run = run, logs = logs, screenshot = screenshot,
	capturePart = capturePart, confirmPart = confirmPart,
}

local function dispatch(request)
	assert(game:GetService("RunService"):IsEdit(), "Studio is not in edit mode")
	assert(DateTime.now().UnixTimestampMillis < request.expiresAt, "Expired command")
	return operations[request.kind](request)
end

local function execute(request)
	local reply
	local worker = task.defer(function()
		local ok, result = pcall(dispatch, request)
		reply = { id = request.id, ok = ok, result = if ok then result else tostring(result) }
	end)
	while not reply do
		if DateTime.now().UnixTimestampMillis >= request.expiresAt - 250 then
			pcall(task.cancel, worker)
			return { id = request.id, ok = false, result = "Studio " .. request.kind .. " timed out" }
		end
		task.wait()
	end
	return reply
end

local function post(route, token, body)
	local encoded = Http:JSONEncode(body)
	if #encoded > 1024 * 1024 and not (body.ok and body.result.rgba) then
		encoded = Http:JSONEncode({ id = body.id, ok = false, result = "Studio reply exceeds 1 MiB" })
	end
	local response = Http:RequestAsync({
		Url = endpoint .. route,
		Method = "POST",
		Headers = { ["Content-Type"] = "application/json", ["X-Hephaistos"] = token },
		Body = encoded,
	})
	if response.Success then return Http:JSONDecode(response.Body) end
	return nil
end

local function serve(sessionId)
	local paired = post("/pair", secret, { version = "1.2.0", sessionId = sessionId })
	if not paired then return end
	local reply = {}
	while true do
		local request = post("/poll", paired.token, reply)
		if not request then return end
		reply = {}
		if request.kind then
			reply = execute(request)
		else
			task.wait(0.25)
		end
	end
end

local markerName = "ROJO_OPEN_" .. game:GetService("StudioService"):GetUserId()
local function observe(marker)
	if marker.Name ~= markerName or not marker:IsA("Configuration") or marker.Archivable then return end
	local id = marker:GetAttribute("SessionId")
	if type(id) == "string" then
		task.spawn(function()
			local ok = pcall(serve, id)
			if not ok then warn("Hephaistos companion disconnected. Check localhost access.") end
		end)
	end
end

game.ChildAdded:Connect(observe)
local marker = game:FindFirstChild(markerName)
if marker then observe(marker) end
