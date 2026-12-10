--!strict
local function __hephRun(services: { string }?): string
	local encoding = game:GetService("EncodingService")
	local http = game:GetService("HttpService")
	local scripts: { { path: { string }, class: string, hash: string } } = {}
	local function walk(instance: Instance, path: { string }): ()
		if instance:IsA("LuaSourceContainer") then
			local hash = encoding:ComputeBufferHash(buffer.fromstring(instance.Source), Enum.HashAlgorithm.Sha256)
			local hex: { string } = table.create(buffer.len(hash))
			for index = 0, buffer.len(hash) - 1 do
				hex[index + 1] = string.format("%02x", buffer.readu8(hash, index))
			end
			table.insert(scripts, { path = path, class = instance.ClassName, hash = table.concat(hex) })
		end
		for _, child in instance:GetChildren() do
			local childPath = table.clone(path)
			table.insert(childPath, child.Name)
			walk(child, childPath)
		end
	end
	if services then
		for _, name in services do
			local service = game:FindFirstChild(name)
			if service then
				walk(service, { service.Name })
			end
		end
	else
		for _, service in game:GetChildren() do
			walk(service, { service.Name })
		end
	end
	return http:JSONEncode(scripts)
end
