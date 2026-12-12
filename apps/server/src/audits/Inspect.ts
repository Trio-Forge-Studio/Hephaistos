import * as Schema from "effect/Schema";

const scope = Schema.Literals([
  "Workspace",
  "StarterGui",
  "StarterPlayer",
  "StarterPack",
  "ReplicatedStorage",
  "ServerStorage",
]);
export const parameters = {
  kind: Schema.Literals(["map", "rig", "asset", "ui", "performance"]),
  path: Schema.optionalKey(
    Schema.NonEmptyArray(Schema.NonEmptyString.check(Schema.isMaxLength(128))).check(
      Schema.isMaxLength(32),
    ),
  ),
};
export const Input = Schema.Struct(parameters);
export type Input = typeof Input.Type;

export function resolveScope({ kind, path }: Input) {
  if (kind === "performance") return path ? undefined : [];
  const root = kind === "ui" ? "StarterGui" : "Workspace";
  if (!path) return [root];
  if (!Schema.is(scope)(path[0]) || (kind === "map" && path[0] !== "Workspace")) return undefined;
  return path;
}

const performance = `
local frames = {}
local heartbeat = game:GetService("RunService").Heartbeat
local stop = os.clock() + 1
repeat
  table.insert(frames, heartbeat:Wait() * 1000)
until #frames >= 60 or os.clock() >= stop
return { frames = frames, memoryMb = game:GetService("Stats"):GetTotalMemoryUsageMb() }
`;

const parts = `
if not item:IsA("BasePart") or item:IsA("Terrain") then return end
local p, s = item.Position, item.Size
local r = item.Orientation
local part = {
  kind = "part", className = item.ClassName,
  anchored = item.Anchored, position = {p.X, p.Y, p.Z}, size = {s.X, s.Y, s.Z},
  rotation = {r.X, r.Y, r.Z},
}
if item:IsA("MeshPart") then part.missingMesh = item.MeshId == "" end
`;
const collect = {
  map:
    parts +
    `
if item:IsA("Part") and item.Shape == Enum.PartType.Block and r.Magnitude == 0 then
  part.block = true
  local origin = p - Vector3.new(0, s.Y / 2 - 0.001, 0)
  part.supported = workspace:Raycast(origin, Vector3.new(0, -0.051, 0)) ~= nil
end
return part
`,
  asset: parts + "\nreturn part",
  rig: `
if not (item:IsA("JointInstance") or item:IsA("WeldConstraint")) then return end
local a, b = item.Part0, item.Part1
return {
  kind = "joint", className = item.ClassName, enabled = item.Enabled,
  missing0 = a == nil, missing1 = b == nil, same = a ~= nil and a == b,
}
`,
  ui: `
if not item:IsA("GuiObject") then return end
local screen = item:FindFirstAncestorWhichIsA("ScreenGui")
if not screen or not screen.Enabled then return end
local node = item
while node ~= screen do
  if node:IsA("GuiObject") and not node.Visible then return end
  node = node.Parent
end
local function rect(object)
  local p, s = object.AbsolutePosition, object.AbsoluteSize
  return {p.X, p.Y, s.X, s.Y}
end
local parent = item.Parent
return {
  kind = "gui", className = item.ClassName, bounds = rect(item), screen = rect(screen),
  clip = if parent:IsA("GuiObject") and parent.ClipsDescendants and not parent:IsA("ScrollingFrame") then rect(parent) else nil,
  button = item:IsA("GuiButton"), rotated = item.AbsoluteRotation ~= 0,
}
`,
};

export const maxItems = 256;
export const maxNodes = 4096;
export function inspect(kind: Input["kind"], path: readonly string[]) {
  if (kind === "performance") return performance;
  return `
local root = game
for _, name in game:GetService("HttpService"):JSONDecode(${JSON.stringify(JSON.stringify(path))}) do
  local match
  for _, child in root:GetChildren() do
    if child.Name == name then
      if match then return { issue = "ambiguous-path" } end
      match = child
    end
  end
  if not match then return { issue = "missing-path" } end
  root = match
end
local function read(item)
  ${collect[kind]}
end
local queue, entries, parents = {root}, {}, {0}
local visited, truncated = 0, false
while visited < #queue do
  visited += 1
  local item = queue[visited]
  local data = read(item)
  if data then
    if #entries == ${maxItems} then truncated = true break end
    local full = item:GetFullName()
    if #full > 512 then
      full = string.sub(full, 1, utf8.offset(full, 0, 510) - 1) .. "..."
    end
    data.path = full
    data.parent = parents[visited]
    table.insert(entries, data)
  end
  for _, child in item:GetChildren() do
    if #queue >= ${maxNodes} then truncated = true break end
    table.insert(queue, child)
    table.insert(parents, visited)
  end
end
return { visited = visited, truncated = truncated, entries = entries }
`;
}
