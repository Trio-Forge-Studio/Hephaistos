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

local function post(route, token, body)
	local response = Http:RequestAsync({
		Url = endpoint .. route,
		Method = "POST",
		Headers = { ["Content-Type"] = "application/json", ["X-Hephaistos"] = token },
		Body = Http:JSONEncode(body),
	})
	if response.Success then return Http:JSONDecode(response.Body) end
	return nil
end

local function serve(sessionId)
	local paired = post("/pair", secret, { version = "1.0.0", sessionId = sessionId })
	if not paired then return end
	local reply = {}
	while true do
		local request = post("/poll", paired.token, reply)
		if not request then return end
		reply = {}
		if request.kind == "query" then
			local ok, result = pcall(query, request)
			reply = { id = request.id, ok = ok, result = result }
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
