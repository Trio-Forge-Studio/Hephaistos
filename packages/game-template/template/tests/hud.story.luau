local packages = game.ReplicatedStorage.rbxts_include.node_modules["@rbxts"]
local Vide = require(packages.vide.src)
local atom = require(packages.charm.src).atom
local Hud = require(game.StarterPlayer.StarterPlayerScripts.TS.hud).Hud

return {
	vide = Vide,
	controls = { Double = false },
	story = function(props)
		local state = atom({ count = 0 })
		return Hud(state, function()
			local amount = if props.controls.Double() then 2 else 1
			state({ count = state().count + amount })
		end)
	end,
}
