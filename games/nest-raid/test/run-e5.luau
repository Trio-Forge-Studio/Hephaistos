--!strict

local DataStoreService = game:GetService("DataStoreService")
local HttpService = game:GetService("HttpService")
local RunService = game:GetService("RunService")
local ServerScriptService = game:GetService("ServerScriptService")

return function(context: { Adapter: string }): ()
	assert(RunService:IsServer() and not RunService:IsStudio(), "E5 needs a non-Studio server context")

	local adapterName = context.Adapter
	local saves = ServerScriptService:WaitForChild("TS"):WaitForChild("saves")
	local adapterModule = saves:FindFirstChild(adapterName)
	assert(adapterModule and adapterModule:IsA("ModuleScript"), `missing adapter {adapterName}`)
	local name = "E5PlayerSaves"
	local adapter = if adapterName == "profile-store"
		then require(adapterModule).createProfileStoreAdapter(name)
		else require(adapterModule).createDataForgeAdapter(name)

	local userId = 123
	local profile = assert(adapter:load(userId), "could not load new profile")
	local initial = profile:read()
	local ok, duplicate = pcall(function()
		return adapter:load(userId)
	end)
	local held = if not ok then { result = "refused", message = tostring(duplicate) }
		elseif duplicate == nil then { result = "refused" }
		else { result = "loaded" }
	profile:write({ coins = 137.5, eggs = { ["2"] = "jade", ["6"] = "golden" } })
	profile:release()
	local reopened = assert(adapter:load(userId), "could not reload released profile")
	local changed = reopened:read()
	reopened:release()
	local stored = DataStoreService:GetDataStore(name):GetAsync(tostring(userId)) ~= nil

	print("@e5 " .. HttpService:JSONEncode({
		initial = initial,
		reloaded = changed,
		held = held,
		dataStoreRecord = stored,
	}))
	print("@done")
end