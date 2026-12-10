--!strict
local function __hephRun(path: { string }): string
	local http = game:GetService("HttpService")
	local player = __hephPlayer()
	local gui = if player then player:FindFirstChildOfClass("PlayerGui") else nil
	local element = __hephResolve(path)
	if gui == nil or element == nil or not element:IsA("GuiObject") or not element:IsDescendantOf(gui) then
		return http:JSONEncode({ note = "The GUI element is missing: " .. table.concat(path, ".") })
	end
	local center = __hephVisibleCenter(element)
	if center == nil or (element:IsA("GuiButton") and not element.Active) then
		return http:JSONEncode({ note = "The GUI element is invisible or inactive: " .. table.concat(path, ".") })
	end
	local inset = game:GetService("GuiService"):GetGuiInset()
	local viewport = center + inset
	local x, y = math.floor(viewport.X), math.floor(viewport.Y)
	-- Hit testing uses GUI coordinates. Simulated mouse input uses viewport pixels.
	local top = gui:GetGuiObjectsAtPosition(math.floor(center.X), math.floor(center.Y))[1]
	if top == nil or (top ~= element and not top:IsDescendantOf(element)) then
		local covering = if top then top:GetFullName() else "no GUI element"
		return http:JSONEncode({ note = "The click point hits " .. covering .. " at " .. x .. ", " .. y })
	end
	return http:JSONEncode({ ready = true, x = x, y = y })
end
