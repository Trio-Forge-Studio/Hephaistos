return function(target)
	game:GetService("StarterGui"):SetCoreGuiEnabled(Enum.CoreGuiType.PlayerList, false)
	local vide = require(game.ReplicatedStorage.rbxts_include.node_modules["@rbxts"].vide.src)
	local Hud = require(game.StarterPlayer.StarterPlayerScripts.TS.hud).Hud
	local function state()
		return {
			score = { trust = 16, eggs = 2, streak = 12, charges = 3, deadline = 0, gain = 4 },
			hint = "raid", seconds = 0, toast = "Perfect",
		}
	end
	return vide.mount(function() return Hud(state) end, target)
end
