--!strict
type JsonValue = boolean | number | string | { JsonValue } | { [string]: JsonValue }
type Observation =
	{ kind: "value", value: JsonValue }
	| { kind: "truthy", value: JsonValue? }
	| { kind: "falsy", value: boolean? }
	| { kind: "error", message: string }

local function __hephComparable(value: unknown, visiting: { [unknown]: boolean }): JsonValue
	if type(value) == "boolean" then
		return value
	elseif type(value) == "number" and math.isfinite(value) then
		return value
	elseif type(value) == "string" and utf8.len(value) then
		return value
	elseif type(value) ~= "table" then
		error("Cannot compare value of type " .. typeof(value), 0)
	end
	if visiting[value] then
		error("Cannot compare a cyclic table", 0)
	end
	visiting[value] = true
	local array: { JsonValue } = {}
	local dictionary: { [string]: JsonValue } = {}
	local indexed, largest, named = 0, 0, 0
	for key, item in value do
		local child = __hephComparable(item, visiting)
		if type(key) == "string" and utf8.len(key) then
			dictionary[key] = child
			named += 1
		elseif type(key) == "number" and key >= 1 and key % 1 == 0 then
			array[key] = child
			indexed += 1
			largest = math.max(key, largest)
		else
			error("Table keys must be strings or positive integer indices", 0)
		end
	end
	visiting[value] = nil
	if largest ~= indexed or (indexed > 0 and named > 0) then
		error("Table has missing indices or mixes string and numeric keys", 0)
	end
	return if named > 0 then dictionary else array
end

local function __hephObserve(expression: () -> unknown, truthy: boolean): Observation
	local ok, value = pcall(expression)
	if not ok then
		return { kind = "error", message = tostring(value) }
	end
	if truthy and (value == false or value == nil) then
		return { kind = "falsy", value = value }
	end
	local comparable, result = pcall(__hephComparable, value, {})
	if truthy then
		return { kind = "truthy", value = if comparable then result else "<" .. typeof(value) .. ">" }
	end
	if not comparable then
		return { kind = "error", message = tostring(result) }
	end
	return { kind = "value", value = result }
end

local function __hephPoll(run: () -> { Observation }): string
	local ok, observations = pcall(run)
	return game:GetService("HttpService"):JSONEncode(
		if ok then { observations = observations } else { error = tostring(observations) }
	)
end
