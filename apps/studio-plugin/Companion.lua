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

local operations = { query = query, run = run, logs = logs, screenshot = screenshot }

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
	local paired = post("/pair", secret, { version = "1.1.0", sessionId = sessionId })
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
