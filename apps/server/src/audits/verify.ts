import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { auditTool } from "./Audit.ts";

const findings = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ code: Schema.String })));

export async function verifyAudits(session: {
  run: (code: string) => Promise<{ output: string }>;
}) {
  const name = "Audit_" + randomUUID();
  const work = { threadId: name, folder: name };
  const tool = auditTool(() => Effect.succeed(session));
  const read = async (kind: string, root?: string) => {
    const result = await Effect.runPromise(
      tool.run(work, { kind, ...(root ? { path: [root, name] } : {}) }),
    );
    const data = result.structuredContent;
    assert(!result.isError, JSON.stringify(data));
    assert.equal(data.kind, kind);
    if (root) {
      assert.equal(data.truncated, false);
      console.log(
        "Audit",
        kind,
        "subjects",
        data.subjects,
        "findings",
        findings(data.findings).map((f) => f.code),
      );
    }
    return data;
  };
  const requireCodes = (data: Schema.JsonObject, ...codes: string[]) => {
    const found = new Set(findings(data.findings).map((f) => f.code));
    for (const code of codes) assert(found.has(code), JSON.stringify(data));
  };
  try {
    await session.run(`
local model = Instance.new("Model")
model.Name = "${name}"
model.Parent = workspace
for i = 1, 2 do
  local block = Instance.new("Part")
  block.Name = "Block" .. i
  block.Size = Vector3.new(4, 2, 4)
  block.Position = Vector3.new(1000 + i, 500, 300)
  block.Anchored = i == 1
  block.Parent = model
end
local joint = Instance.new("Motor6D")
joint.Part0 = model.Block1
joint.Parent = model
local screen = Instance.new("ScreenGui")
screen.Name = "${name}"
screen.Parent = game:GetService("StarterGui")
for i = 1, 2 do
  local button = Instance.new("TextButton")
  button.Name = "Button"..i
  button.Size = UDim2.fromOffset(40,40)
  button.Position = UDim2.fromOffset(-50,30)
  button.Parent = screen
end
return true
`);
    requireCodes(
      await read("map", "Workspace"),
      "unanchored",
      "unsupported-center",
      "coplanar-tops",
    );
    requireCodes(await read("rig", "Workspace"), "missing-endpoint");
    const asset = await read("asset", "Workspace");
    assert(Array.isArray(asset.parts));
    assert.equal(asset.parts.length, 2);
    requireCodes(asset, "unanchored");
    requireCodes(await read("ui", "StarterGui"), "off-screen", "button-overlap");
    const timing = await read("performance");
    assert(typeof timing.samples === "number" && timing.samples > 0);
    assert(typeof timing.memoryMb === "number" && timing.memoryMb > 0);
    console.log("Audit performance", timing);
  } finally {
    await session.run(`
for _, root in {workspace, game:GetService("StarterGui")} do
  local probe = root:FindFirstChild("${name}")
  if probe then probe:Destroy() end
end
return true
`);
  }
}
