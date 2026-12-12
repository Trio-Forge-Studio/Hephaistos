local Http = game:GetService("HttpService")
local RunService = game:GetService("RunService")
local Test = game:GetService("StudioTestService")
local encoding = game:GetService("EncodingService")
local function digest(value)
	return encoding:ComputeBufferHash(buffer.fromstring(value), Enum.HashAlgorithm.Sha256)
end

local function fingerprint(services)
	local scripts = {}
	for _, name in services do
		local root = game:FindFirstChild(name)
		if not root then continue end
		for _, object in root:GetDescendants() do
			if not object:IsA("LuaSourceContainer") then continue end
			local path = {}
			local item = object
			while item ~= game do
				table.insert(path, 1, item.Name)
				item = item.Parent
			end
			local hash = digest((object.Source:gsub("\r\n", "\n")))
			local hex = buffer.tostring(hash):gsub(".", function(byte)
				return string.format("%02x", string.byte(byte))
			end)
			table.insert(scripts, {path = path, className = object.ClassName, sha256 = hex})
		end
	end
	return scripts
end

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

local function compile(code)
	local module = Instance.new("ModuleScript")
	module.Name = "HephaistosRun"
	local ok, chunk = pcall(function()
		module.Source = "return function()\n" .. code .. "\nend"
		return require(module)
	end)
	module:Destroy()
	if not ok then error(chunk, 0) end
	return chunk
end

local function run(request)
	local value = compile(request.code)()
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

local function captureId(request)
	local contentId
	game:GetService("CaptureService"):CaptureScreenshot(function(id)
		contentId = id
	end)
	while not contentId do
		assert(DateTime.now().UnixTimestampMillis < request.expiresAt - 1000, "CaptureService did not return a screenshot")
		task.wait()
	end
	return contentId
end

local function pixelsFor(contentId)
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

local function capture(request)
	return pixelsFor(captureId(request))
end

local function screenshot(request)
	local ok, result = pcall(capture, request)
	if ok then return result end
	if DateTime.now().UnixTimestampMillis + 2000 >= request.expiresAt then error(result, 0) end
	return capture(request)
end

local relayName = "HephaistosPlay"
local chunkSize = 48 * 1024
local maxReply = 24 * 1024 * 1024
local compression = Enum.CompressionAlgorithm.Zstd

local function proofFor(key, channel, value)
	return buffer.tostring(encoding:Base64Encode(digest(channel .. ":" .. value .. ":" .. key)))
end

local function roundKey(round)
	if type(round) ~= "string" or #round ~= 36 or not round:match("^[%x%-]+$") then return nil end
	local deadline = os.clock() + 3
	repeat
		local key = plugin:GetSetting(relayName .. round)
		if key then return key end
		task.wait(0.1)
	until os.clock() >= deadline
	return nil
end

local function readConsole(role, round)
	local marker = role .. "@" .. round
	print(marker)
	local deadline = os.clock() + 5
	repeat
		task.wait()
		local history = game:GetService("LogService"):GetLogHistory()
		local found = false
		local errors = {}
		for _, entry in history do
			if entry.message == marker then found = true end
			if entry.messageType == Enum.MessageType.MessageError and #errors < 32 then
				local message = entry.message
				if #message > 2048 then message = message:sub(1, utf8.offset(message, 0, 2049) - 1) .. "..." end
				table.insert(errors, message)
			end
		end
		if found then return { marker = marker, entries = #history, errors = errors } end
	until os.clock() >= deadline
	error("Missing " .. role .. " console marker")
end

local function playPlayer()
	local players = game:GetService("Players")
	return players.LocalPlayer or players:GetPlayers()[1]
end

local function resolve(path)
	local parts = string.split(path, ".")
	local player = playPlayer()
	local target
	if parts[1] == "PlayerGui" then
		target = player and player:FindFirstChildOfClass("PlayerGui")
	elseif parts[1] == "Character" then
		target = player and player.Character
	else
		target = game:FindFirstChild(parts[1])
	end
	for index = 2, #parts do
		if not target then return nil end
		target = target:FindFirstChild(parts[index])
	end
	return target
end

local function positionOf(target)
	if not target then return nil end
	if target:IsA("BasePart") then return target.Position end
	if target:IsA("Model") then return target:GetPivot().Position end
	if target:IsA("Attachment") then return target.WorldPosition end
	return nil
end

local function inside(point, size)
	return point.X >= 0 and point.Y >= 0 and point.X < size.X and point.Y < size.Y
end

local function visibleCenter(element)
	local center = element.AbsolutePosition + element.AbsoluteSize / 2
	local viewport = center + game:GetService("GuiService"):GetGuiInset()
	local camera = workspace.CurrentCamera
	if not camera or not inside(viewport, camera.ViewportSize) then return nil end
	local current = element
	while current do
		if current:IsA("ScreenGui") then
			if current.Enabled then return center, viewport end
			return nil
		end
		if current:IsA("GuiObject") then
			if not current.Visible then return nil end
			if (current == element or current.ClipsDescendants)
				and not inside(center - current.AbsolutePosition, current.AbsoluteSize) then return nil end
		end
		current = current.Parent
	end
	return nil
end

local function matchesText(check)
	local root = resolve(check.at or "PlayerGui")
	if not root then return false end
	local elements = root:GetDescendants()
	table.insert(elements, root)
	for _, element in elements do
		if (element:IsA("TextLabel") or element:IsA("TextBox") or element:IsA("TextButton"))
			and element.TextTransparency < 1 and visibleCenter(element) then
			local text = element.ContentText
			if check.text == text or (check.text_contains and text:find(check.text_contains, 1, true)) then return true end
		end
	end
	return false
end

local function awaitTarget(deadline, read)
	repeat
		local target, reason = read()
		if target then return target end
		if os.clock() + 0.1 >= deadline then error(reason, 0) end
		task.wait(0.1)
	until false
end

local function clickPoint(path)
	local target = resolve(path)
	local gui = resolve("PlayerGui")
	if not target or not target:IsA("GuiObject") or not gui or not target:IsDescendantOf(gui) then
		return nil, "The GUI element is missing: " .. path
	end
	local center, point = visibleCenter(target)
	if not center or (target:IsA("GuiButton") and (not target.Active or not target.Interactable)) then
		return nil, "The GUI element is invisible or inactive: " .. path
	end
	local top = gui:GetGuiObjectsAtPosition(math.floor(center.X), math.floor(center.Y))[1]
	if top and (top == target or top:IsDescendantOf(target)) then return point end
	return nil, "The click does not reach " .. path
end

local function activatePrompt(path, deadline)
	local prompt = awaitTarget(deadline, function()
		local target = resolve(path)
		if not target or not target:IsA("ProximityPrompt") or not target.Enabled then
			return nil, "Missing or disabled prompt: " .. path
		end
		local position = positionOf(target.Parent)
		local root = resolve("Character.HumanoidRootPart")
		if not position or not root or (root.Position - position).Magnitude > target.MaxActivationDistance then
			return nil, "Player outside prompt range: " .. path
		end
		return target
	end)
	local position = positionOf(prompt.Parent)
	local camera = assert(workspace.CurrentCamera, "Missing Play camera")
	local frame, mode = camera.CFrame, camera.CameraType
	local ok, message = pcall(function()
		camera.CameraType = Enum.CameraType.Scriptable
		camera.CFrame = CFrame.lookAt(position + Vector3.new(0, 9, 14), position)
		local hold = prompt.HoldDuration + 0.2
		assert(os.clock() + 0.7 + hold < deadline, "Not enough time to hold " .. path)
		task.wait(0.7)
		assert(prompt.Parent and prompt.Enabled, "Prompt disappeared: " .. path)
		prompt:InputHoldBegin()
		task.wait(hold)
		if prompt.Parent then prompt:InputHoldEnd() end
	end)
	camera.CFrame, camera.CameraType = frame, mode
	if not ok then error(message, 0) end
end

local function action(request)
	local deadline = os.clock() + request.timeout
	if request.arrange then
		local run = compile("return function(saved)\n" .. request.prelude .. "\n" .. request.arrange .. "\nend")()
		run(request.saved)
	elseif request.goto then
		local point = awaitTarget(deadline, function()
			local position = positionOf(resolve(request.goto.to))
			if not position then return nil, "Missing destination: " .. request.goto.to end
			if not resolve("Character") then return nil, "Missing player character" end
			return position
		end)
		resolve("Character"):PivotTo(CFrame.new(point + Vector3.new(table.unpack(request.goto.offset))))
	elseif request.prompt then
		activatePrompt(request.prompt, deadline)
	else
		local input = assert(game:GetService("UserInputService"):CreateVirtualInput(), "Virtual input unavailable")
		if request.press then
			local key = Enum.KeyCode[request.press.key]
			input:SendKey(true, key)
			task.wait(request.press.hold)
			input:SendKey(false, key)
		else
			local point = awaitTarget(deadline, function() return clickPoint(request.click) end)
			input:SendMousePosition(point)
			RunService.Heartbeat:Wait()
			input:SendMouseButton(point, Enum.UserInputType.MouseButton1, true)
			RunService.Heartbeat:Wait()
			input:SendMouseButton(point, Enum.UserInputType.MouseButton1, false)
		end
	end
	assert(os.clock() <= deadline, "Play action exceeded its timeout")
	return true
end

local function comparable(value, visiting)
	if type(value) == "boolean" or (type(value) == "string" and utf8.len(value))
		or (type(value) == "number" and math.isfinite(value)) then return value end
	assert(type(value) == "table", "Cannot compare a " .. typeof(value))
	assert(not visiting[value], "Cannot compare a cyclic table")
	visiting[value] = true
	local copy, count, last, named = {}, 0, 0, false
	for key, child in value do
		if type(key) == "string" and utf8.len(key) then
			named = true
		else
			assert(type(key) == "number" and key >= 1 and key % 1 == 0, "Invalid table index")
			last = math.max(last, key)
			count += 1
		end
		copy[key] = comparable(child, visiting)
	end
	visiting[value] = nil
	assert(count == last and (count == 0 or not named), "Cannot compare a sparse or mixed table")
	return copy
end

local function preparePoll(plan)
	local code = { "return function(saved)", plan.prelude, "return {" }
	for index, read in plan.reads do
		if read.expression then
			table.insert(code, "[" .. index .. "] = function() return (\n" .. read.expression .. "\n) end,")
		end
	end
	table.insert(code, "} end")
	local prepare = compile(table.concat(code, "\n"))()
	return function()
		local ok, expressions = pcall(prepare, plan.saved)
		local results = {}
		for index, read in plan.reads do
			local success, value = pcall(function()
				if not read.expression then return matchesText(read) end
				if not ok then error(expressions, 0) end
				local observed = expressions[index]()
				if read.truthy then return not not observed end
				return comparable(observed, {})
			end)
			results[index] = if success then { value = value } else { problem = tostring(value) }
		end
		return results
	end
end

local clientPoll
local function clientRead(round, request)
	if request.kind == "console" then return readConsole("client", round) end
	if request.kind == "screenshot" then return {contentId = captureId(request)} end
	if request.kind == "action" then return action(request) end
	assert(request.kind == "poll", "Unknown Play read")
	if request.reads then clientPoll = preparePoll(request) end
	return clientPoll()
end

local function playClient()
	local relay = game:GetService("ReplicatedStorage"):WaitForChild(relayName, 12)
	if not relay or not relay:IsA("RemoteEvent") then return end
	if not game:IsLoaded() then game.Loaded:Wait() end
	local round = relay:GetAttribute("Round")
	local key = roundKey(round)
	if not key or relay:GetAttribute("Proof") ~= proofFor(key, "relay", round) then return end
	local sequence = 0
	relay.OnClientEvent:Connect(function(id, body, proof)
		if id ~= sequence + 1 or type(body) ~= "string" or proof ~= proofFor(key, "read" .. id, body) then return end
		sequence = id
		local ok, value = pcall(clientRead, round, Http:JSONDecode(body))
		local json = Http:JSONEncode({ ok = ok, value = if ok then value else tostring(value) })
		local data = buffer.tostring(encoding:CompressBuffer(buffer.fromstring(json), compression))
		for start = 1, #data, chunkSize do
			local chunk = data:sub(start, start + chunkSize - 1)
			local hash = proofFor(key, "reply" .. id .. ":" .. start .. ":" .. #data, chunk)
			relay:FireServer(id, start, #data, chunk, hash)
		end
	end)
	local deadline = os.clock() + 15
	repeat
		relay:FireServer(0, proofFor(key, "ready", round))
		task.wait(0.25)
	until sequence > 0 or not relay.Parent or os.clock() >= deadline
end

local function connectClient(round, key)
	local players = game:GetService("Players")
	local relay = Instance.new("RemoteEvent")
	relay.Name = relayName
	relay.Archivable = false
	relay:SetAttribute("Round", round)
	relay:SetAttribute("Proof", proofFor(key, "relay", round))
	local player, reply
	local sequence = 0
	local chunks = {}
	local received = 0
	relay.OnServerEvent:Connect(function(sender, id, start, total, chunk, hash)
		if id ~= sequence or sender ~= players:GetPlayers()[1] then return end
		if id == 0 then
			if start == proofFor(key, "ready", round) then player = sender end
			return
		end
		if sender ~= player or reply or start ~= received + 1 or type(total) ~= "number" or total > maxReply
			or type(chunk) ~= "string" or #chunk > chunkSize or received + #chunk > total then return end
		if hash ~= proofFor(key, "reply" .. id .. ":" .. start .. ":" .. total, chunk) then return end
		table.insert(chunks, chunk)
		received += #chunk
		if received == total then reply = buffer.fromstring(table.concat(chunks)) end
	end)
	relay.Parent = game:GetService("ReplicatedStorage")
	local deadline = os.clock() + 15
	while not player do
		assert(os.clock() < deadline, "Missing Play client")
		task.wait()
	end
	return function(request, timeout)
		sequence += 1
		received, reply = 0, nil
		table.clear(chunks)
		local body = Http:JSONEncode(request)
		relay:FireClient(player, sequence, body, proofFor(key, "read" .. sequence, body))
		local untilTime = os.clock() + timeout
		while not reply do
			assert(os.clock() < untilTime, "Missing client " .. request.kind .. " reply")
			task.wait()
		end
		assert(encoding:GetDecompressedBufferSize(reply, compression) <= maxReply, "Play reply too large")
		local result = Http:JSONDecode(buffer.tostring(encoding:DecompressBuffer(reply, compression)))
		assert(result.ok, result.value)
		return result.value
	end
end

local function equal(a, b)
	if type(a) ~= "table" or type(b) ~= "table" then return a == b end
	for key, value in a do
		if not equal(value, b[key]) then return false end
	end
	for key in b do
		if a[key] == nil then return false end
	end
	return true
end

local function perform(step, prelude, saved, client, report)
	local request = { kind = "action", timeout = step.timeout }
	if step.arrange then
		local side = if step.arrange.server then "server" else "client"
		request.arrange = step.arrange[side]
		request.prelude = prelude[side] or ""
		request.saved = comparable(saved, {})
		report.arrangements += 1
		if side == "server" then return action(request) end
	elseif step.goto then
		request.goto = step.goto
		return action(request)
	elseif step.click or step.press or step.prompt then
		request.click, request.press, request.prompt = step.click, step.press, step.prompt
	else
		return
	end
	client(request, step.timeout + 5)
end

local function checkStep(step, prelude, saved, client, result, report)
	perform(step, prelude, saved, client, report)
	local serverReads, clientReads = {}, {}
	local serverValues, clientValues
	local function read(list, description)
		table.insert(list, description)
		local index = #list
		return function()
			local item = (if list == serverReads then serverValues else clientValues)[index]
			if item.problem then error(item.problem, 0) end
			return item.value
		end
	end
	local function test(check)
		if check.text or check.text_contains then
			local matched = read(clientReads, check)
			return function()
				local value = matched()
				return value, {matched = value}
			end
		end
		local truthy = check.equals == nil and not (check.server and check.client)
		local left = check.server and read(serverReads, { expression = check.server, truthy = truthy })
		local right = check.client and read(clientReads, { expression = check.client, truthy = truthy })
		if left and right then
			return function()
				local server, clientValue = left(), right()
				return equal(server, clientValue), {server = server, client = clientValue}
			end
		end
		local observe = left or right
		local side = if left then "server" else "client"
		return function()
			local value = observe()
			return if truthy then value else equal(value, check.equals), {[side] = value}
		end
	end
	local waits, expects, saves = {}, {}, {}
	for index, check in step.wait_for do waits[index] = test(check) end
	for index, check in step.expect do expects[index] = test(check) end
	for name, source in step.save or {} do
		saves[name] = read(if source.server then serverReads else clientReads, { expression = source.server or source.client })
	end
	local serverPoll = if #serverReads > 0 then preparePoll({
		reads = serverReads, prelude = prelude.server or "", saved = comparable(saved, {}),
	}) else nil
	local request = { kind = "poll", reads = clientReads, prelude = prelude.client or "", saved = saved }
	local function evaluate(tests, offset)
		local failure, problem
		for index, observe in tests do
			local ok, value, observation = pcall(observe)
			result.checks[offset + index] = ok and value == true
			result.observed[offset + index] = if ok then observation else {error = tostring(value)}
			if not ok then
				problem = tostring(value)
			elseif not value then
				failure = index
			end
		end
		return failure, problem
	end
	local deadline = os.clock() + step.timeout
	repeat
		local start = os.clock()
		if serverPoll then serverValues = serverPoll() end
		if #clientReads > 0 then
			clientValues = client(request, math.max(0, deadline - start) + 5)
			request = { kind = "poll" }
		end
		local failure, problem = evaluate(waits, 0)
		if not failure and not problem then
			failure, problem = evaluate(expects, #waits)
			if failure then return "false", "Expectation " .. failure .. " was false" end
			if problem then return "error", problem end
			for name, observe in saves do saved[name] = observe() end
			return "passed", ""
		end
		local pause = math.min(start + 0.1, deadline) - os.clock()
		if pause > 0 then task.wait(pause) end
		if os.clock() >= deadline then
			if failure then return "false", "Timed out waiting for " .. step.id .. " check " .. failure end
			return "error", problem
		end
	until false
end

local function playError(round, code, message)
	return { status = "error", round = round, code = code, message = tostring(message) }
end

local function playServer(args, key)
	local round = args.round
	local code = "playtest-did-not-start"
	local function runScenario()
		local client = connectClient(round, key)
		code = "place-not-current-build"
		local report = { status = "done", round = round, scripts = fingerprint(args.services), steps = {}, arrangements = 0, images = {} }
		local prelude, saved = args.scenario.luau or {}, {}
		for _, step in args.scenario.step do
			local result = { id = step.id, checks = {}, observed = {} }
			table.insert(report.steps, result)
			if step.screenshot then
				code = "studio-tool-failed"
				local captured, image = pcall(client, { kind = "screenshot", expiresAt = DateTime.now().UnixTimestampMillis + step.timeout * 1000 }, step.timeout + 5)
				if captured then
					image.name = step.screenshot
					table.insert(report.images, image)
				else
					result.outcome, result.message = "capture-error", tostring(image)
					break
				end
			end
			code = "step-did-not-finish"
			local ok, outcome, message = pcall(checkStep, step, prelude, saved, client, result, report)
			if not ok then outcome, message = "error", tostring(outcome) end
			result.outcome, result.message = outcome, message
			if outcome ~= "passed" then break end
		end
		code = "consoles-not-read"
		local function console(ok, log)
			if ok then return log end
			return {marker = "", entries = 0, errors = {}, problem = tostring(log)}
		end
		report.client = console(pcall(client, { kind = "console" }, 7))
		report.server = console(pcall(readConsole, "server", round))
		return Http:JSONEncode(report)
	end
	local ended = false
	local function finish(value)
		if ended then return end
		ended = true
		Test:EndTest(proofFor(key, "result", value) .. value)
	end
	task.delay(math.max(0, (args.deadline - DateTime.now().UnixTimestampMillis) / 1000), function()
		finish(Http:JSONEncode(playError(round, code, "Play deadline exceeded")))
	end)
	local ok, result = pcall(runScenario)
	finish(if ok then result else Http:JSONEncode(playError(round, code, result)))
end

if not RunService:IsEdit() then
	if RunService:IsClient() then
		playClient()
	elseif RunService:IsServer() then
		local test = Test:GetTestArgs()
		if type(test) ~= "table" or type(test.hephaistos) ~= "string" then return end
		local key = roundKey(test.round)
		if key and test.proof == proofFor(key, "scenario", test.hephaistos) then
			playServer(Http:JSONDecode(test.hephaistos), key)
		end
	end
	return
end

local activePlay
local function play(request)
	assert(not activePlay, "Play result pending")
	local round = request.round
	local key = Http:GenerateGUID(false)
	local deadline = DateTime.now().UnixTimestampMillis + 30000
	for _, step in request.scenario.step do deadline += step.timeout * 2000 end
	local body = Http:JSONEncode({ round = round, scenario = request.scenario, services = request.services, deadline = deadline })
	local state = { status = "running", round = round }
	activePlay = state
	task.defer(function()
		local code = "playtest-did-not-start"
		local ok, result = pcall(function()
			plugin:SetSetting(relayName .. round, key)
			assert(roundKey(round) == key, "Cannot store Play key")
			local reply = Test:ExecutePlayModeAsync({ round = round, hephaistos = body, proof = proofFor(key, "scenario", body) })
			code = "playtest-did-not-stop"
			assert(Test.EditModeActive, "Studio did not return to edit mode")
			code = "studio-tool-failed"
			assert(type(reply) == "string", "Missing Play report")
			local value = reply:sub(45)
			assert(reply:sub(1, 44) == proofFor(key, "result", value), "Invalid Play report")
			return Http:JSONDecode(value)
		end)
		pcall(function() plugin:SetSetting(relayName .. round, nil) end)
		activePlay = if ok then result else playError(round, code, result)
		task.delay(30, function()
			if activePlay and activePlay.round == round then activePlay = nil end
		end)
	end)
	return state
end

local function playResult(request)
	local report = activePlay
	assert(report and report.round == request.round, "Unknown Play round")
	if report.status == "done" and #report.images > 0 then
		local capture = table.remove(report.images, 1)
		local ok, image = pcall(pixelsFor, capture.contentId)
		if ok then
			image.name = capture.name
			return {status = "image", round = request.round, image = image}
		end
		report.captureError = tostring(image)
		table.clear(report.images)
	end
	if report.status ~= "running" then activePlay = nil end
	return report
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
	fingerprint = function(request) return { scripts = fingerprint(request.services) } end,
	play = play, playResult = playResult,
}

local function dispatch(request)
	if request.kind ~= "playResult" then
		assert(RunService:IsEdit() and Test.EditModeActive and not activePlay, "Studio is not in edit mode")
	end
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
	if #encoded > 1024 * 1024 and not (body.ok and (body.result.rgba or body.result.image)) then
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
