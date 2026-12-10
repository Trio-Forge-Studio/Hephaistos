--!strict
for key in _G do
	if typeof(key) == "Instance" then
		_G[key] = nil
	end
end

return nil
