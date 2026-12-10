--!strict
local function edit(action: string, encoded: string): string
	local store = game:GetService("ReplicatedStorage"):FindFirstChild("TS")
	local source = if store then store:FindFirstChild("rules") else nil
	assert(source and source:IsA("ModuleScript"), "Missing ReplicatedStorage.TS.rules")
	if action == "change" then
		source.Source ..= "\n-- heph replay stale source check\n"
	elseif action == "restore" then
		local original = game:GetService("HttpService"):JSONDecode(encoded)
		assert(type(original) == "string", "The original source is missing")
		source.Source = original
	end
	return source.Source
end
