--!strict
local function __hephContains(point: Vector2, position: Vector2, size: Vector2): boolean
	return point.X >= position.X and point.Y >= position.Y
		and point.X < position.X + size.X and point.Y < position.Y + size.Y
end

local function __hephVisibleCenter(element: GuiObject): Vector2?
	local size = element.AbsoluteSize
	if size.X <= 0 or size.Y <= 0 then
		return nil
	end
	local center = element.AbsolutePosition + size / 2
	local inset = game:GetService("GuiService"):GetGuiInset()
	local camera = workspace.CurrentCamera
	if camera == nil or not __hephContains(center + inset, Vector2.zero, camera.ViewportSize) then
		return nil
	end
	local current: Instance? = element
	while current do
		if current:IsA("ScreenGui") then
			return if current.Enabled then center else nil
		end
		if not current:IsA("GuiObject") or not current.Visible then
			return nil
		end
		if current ~= element and current.ClipsDescendants
			and not __hephContains(center, current.AbsolutePosition, current.AbsoluteSize)
		then
			return nil
		end
		current = current.Parent
	end
	return nil
end

local function __hephText(path: { string }, expected: string, exact: boolean): { matched: boolean, texts: { string } }
	local root = __hephResolve(path)
	if root == nil then
		return { matched = false, texts = {} }
	end
	local instances = root:GetDescendants()
	table.insert(instances, 1, root)
	local texts: { string } = {}
	for _, element in instances do
		if (element:IsA("TextLabel") or element:IsA("TextButton") or element:IsA("TextBox"))
			and element.TextTransparency < 1 and __hephVisibleCenter(element)
		then
			local text = element.ContentText
			if (exact and text == expected) or (not exact and string.find(text, expected, 1, true) ~= nil) then
				return { matched = true, texts = { text } }
			end
			table.insert(texts, text)
		end
	end
	return { matched = false, texts = texts }
end
