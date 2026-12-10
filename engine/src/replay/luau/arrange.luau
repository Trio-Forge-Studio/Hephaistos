--!strict
local function __hephArrange(run: () -> ()): string
	run()
	return "done"
end
