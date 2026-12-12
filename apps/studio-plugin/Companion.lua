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

local function post(endpoint, route, token, body)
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

local session = { isDev = false }

local function anvilIcon(isDev)
	local size = Vector2.new(32, 32)
	local image = game:GetService("AssetService"):CreateEditableImage({ Size = size })
	if not image then return nil end
	local encoding = game:GetService("EncodingService")
	local anvilAlpha = "KLUv/WAAAy0GAMKGGSSAT2v0ArR250NMJPpS0AOPxU5NoGYis4vF9n0BN13awb+WkwI2QH8UQlLHJhpUV6R8AohYI2OOnVcCM8yci9CwTpSJaJ0l4OGRSglZDl2bKMJmn6fg62lumx4q9z8Hrb08Je/oNTcgkIPSxRUTfJSwMAsCCBQCsxDI4AxjmMMd6cCwYtdQ/MIVC1jFwkiHi9PQZXABLMAkhaEMcRCHiDsC453hidEwsnA3wK8VTtn4oB1UgzBo4MTkGoiw4yMZ2QoW"
	local alpha = encoding:DecompressBuffer(encoding:Base64Decode(buffer.fromstring(anvilAlpha)), Enum.CompressionAlgorithm.Zstd)
	local rgb = if isDev then string.char(0x30, 0x61, 0xd9) else string.char(0xff, 0x8a, 0x4c)
	local pixels = buffer.create(buffer.len(alpha) * 4)
	for i = 0, buffer.len(alpha) - 1 do
		buffer.writestring(pixels, i * 4, rgb)
		buffer.writeu8(pixels, i * 4 + 3, buffer.readu8(alpha, i))
	end
	image:WritePixelsBuffer(Vector2.zero, size, pixels)
	return Content.fromObject(image)
end

local function createWidget()
	local info = DockWidgetPluginGuiInfo.new(Enum.InitialDockState.Float, false, true, 332, 180, 240, 160)
	local widget = plugin:CreateDockWidgetPluginGuiAsync("HephaistosStatus", info)
	widget.Name = "HephaistosStatus"
	widget.Title = "Hephaistos"

	local panel = Instance.new("Frame")
	panel.BorderSizePixel = 0
	panel.Size = UDim2.fromScale(1, 1)
	panel.Parent = widget

	local content = Instance.new("Frame")
	content.BackgroundTransparency = 1
	content.AnchorPoint = Vector2.new(0.5, 0.5)
	content.Position = UDim2.fromScale(0.5, 0.5)
	content.Size = UDim2.new(1, -32, 0, 112)
	Instance.new("UISizeConstraint", content).MaxSize = Vector2.new(360, 112)
	content.Parent = panel

	local function label(text, font, size, x, y, height)
		local item = Instance.new("TextLabel")
		item.BackgroundTransparency = 1
		item.BorderSizePixel = 0
		item.Position = UDim2.fromOffset(x, y)
		item.Size = UDim2.new(1, -x, 0, height)
		item.TextXAlignment = Enum.TextXAlignment.Left
		item.Font = font
		item.TextSize = size
		item.Text = text
		item.Parent = content
		return item
	end

	local title = label("Hephaistos", Enum.Font.BuilderSansBold, 19, 42, 0, 32)
	local release = label("v" .. version, Enum.Font.BuilderSans, 14, 0, 0, 32)
	release.TextXAlignment = Enum.TextXAlignment.Right

	local address = label("", Enum.Font.RobotoMono, 15, 0, 46, 36)
	address.BackgroundTransparency = 0
	Instance.new("UICorner", address).CornerRadius = UDim.new(0, 6)
	Instance.new("UIPadding", address).PaddingLeft = UDim.new(0, 12)
	local border = Instance.new("UIStroke", address)
	border.ApplyStrokeMode = Enum.ApplyStrokeMode.Border

	local dot = Instance.new("Frame")
	dot.BorderSizePixel = 0
	dot.Size = UDim2.fromOffset(8, 8)
	dot.Position = UDim2.fromOffset(2, 98)
	Instance.new("UICorner", dot).CornerRadius = UDim.new(1, 0)
	dot.Parent = content
	local status = label("", Enum.Font.BuilderSansMedium, 14, 18, 92, 20)

	local studio = settings().Studio
	local function refresh()
		local theme = studio.Theme
		local colors = Enum.StudioStyleGuideColor
		panel.BackgroundColor3 = theme:GetColor(colors.MainBackground)
		title.TextColor3 = theme:GetColor(colors.MainText)
		release.TextColor3 = theme:GetColor(colors.DimmedText)
		address.BackgroundColor3 = theme:GetColor(colors.InputFieldBackground)
		border.Color = theme:GetColor(colors.InputFieldBorder)
		address.TextColor3 = theme:GetColor(colors.MainText)
		status.TextColor3 = theme:GetColor(colors.MainText)
		address.Text = if session.endpoint then session.endpoint:gsub("^http://", "") else "No active session"
		status.Text = if session.endpoint then "Connected" else "Disconnected"
		dot.BackgroundColor3 = if session.endpoint then Color3.fromRGB(37, 183, 118) else release.TextColor3
	end
	refresh()
	session.refresh = refresh
	studio.ThemeChanged:Connect(refresh)

	local toolbar = plugin:CreateToolbar("Hephaistos")
	local button = toolbar:CreateButton("HephaistosStatus", "Show Hephaistos connection status", if session.isDev then devIconUri else iconUri, "Hephaistos")
	button.ClickableWhenViewportHidden = true
	button.Click:Connect(function()
		widget.Enabled = not widget.Enabled
	end)
	widget:GetPropertyChangedSignal("Enabled"):Connect(function()
		button:SetActive(widget.Enabled)
	end)

	local mark = Instance.new("ImageLabel")
	mark.BackgroundTransparency = 1
	mark.Size = UDim2.fromOffset(32, 32)
	mark.Parent = content

	local displayed
	local function showSession()
		if session.openPanel then widget.Enabled = true end
		if displayed == session.isDev then return end
		displayed = session.isDev
		button.Icon = if displayed then devIconUri else iconUri
		local icon = anvilIcon(displayed)
		if icon then mark.ImageContent = icon end
	end
	session.show = showSession
	showSession()
end

local function poll(endpoint, token, serverProof)
	local reply = {}
	while true do
		local request = post(endpoint, "/poll", token, reply)
		if not request or request.proof ~= serverProof then return end
		reply = {}
		if request.kind then
			reply = execute(request)
		else
			task.wait(0.25)
		end
	end
end

local encoding = game:GetService("EncodingService")
local function digest(value)
	return encoding:ComputeBufferHash(buffer.fromstring(value), Enum.HashAlgorithm.Sha256)
end

local function serve(id, key)
	local ports = digest("Hephaistos:ports:" .. key)
	local deadline = os.clock() + 30
	repeat
		for offset = 0, 4, 2 do
			local port = 16384 + buffer.readu16(ports, offset) % 32768
			local endpoint = "http://127.0.0.1:" .. port
			local function proof(role)
				local hash = digest("Hephaistos:" .. role .. ":" .. id .. ":" .. port .. ":" .. key)
				return buffer.tostring(encoding:Base64Encode(hash))
			end
			local ok, reply = pcall(post, endpoint, "/pair", proof("pair"), { version = version, sessionId = id })
			if ok and type(reply) == "table" and reply.proof == proof("server") then
				session.endpoint = endpoint
				session.isDev = reply.isDev == true
				session.openPanel = reply.openPanel == true
				if session.show then task.defer(session.show) end
				if session.refresh then task.defer(session.refresh) end
				poll(endpoint, proof("poll"), reply.proof)
				return
			end
		end
		task.wait(0.5)
	until os.clock() >= deadline
end

local markerName = "ROJO_OPEN_" .. game:GetService("StudioService"):GetUserId()
local function observe(marker)
	if marker.Name ~= markerName or not marker:IsA("Configuration") or marker.Archivable then return end
	if session.busy or marker:GetAttribute("Host") ~= "127.0.0.1" then return end
	local id = marker:GetAttribute("SessionId")
	local url = marker:GetAttribute("ReadyUrl")
	if type(id) ~= "string" or not id:match("^[%w_%-]+$") or type(url) ~= "string" then return end
	local key = url:match("^http://127%.0%.0%.1:%d+/ready/([a-f0-9]+)%?")
	if not key or #key ~= 64 then return end
	session.busy = true
	task.spawn(function()
		local ok = pcall(serve, id, key)
		session.busy = false
		session.endpoint = nil
		if session.refresh then task.defer(session.refresh) end
		if not ok then warn("Hephaistos companion disconnected. Check localhost access.") end
	end)
end

game.ChildAdded:Connect(observe)
local marker = game:FindFirstChild(markerName)
if marker then observe(marker) end
task.defer(createWidget)
