import { access, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { readScenario } from "./Scenario.ts";

const root = resolve(import.meta.dirname, "../../../..");
const template = join(root, "packages/game-template/template");
const header = 'format = 1\nsummary = "Test"\n';
const valid = '[[step]]\nid = "join"\nexpect = [{ server = "true" }]\n';

async function fixture() {
  const folder = await mkdtemp(join(tmpdir(), "scenario & test "));
  onTestFinished(() => rm(folder, { recursive: true, force: true, maxRetries: 3 }));
  return folder;
}

async function load(body: string) {
  const folder = await fixture();
  await mkdir(join(folder, "scenarios"));
  await writeFile(join(folder, "scenarios/boot.toml"), header + body);
  return readScenario(folder, "boot");
}

it("parses without loading a game's Bun preloads", async () => {
  const folder = await fixture();
  await mkdir(join(folder, "scenarios"));
  await writeFile(join(folder, "scenarios/boot.toml"), header + valid);
  await writeFile(join(folder, "bunfig.toml"), 'preload = ["./preload.js"]');
  await writeFile(join(folder, "preload.js"), 'await Bun.write("executed", "yes")');
  await expect(readScenario(folder, "boot")).resolves.toMatchObject({ format: 1 });
  await expect(access(join(folder, "executed"))).rejects.toMatchObject({ code: "ENOENT" });
});

it("reads the template's boot checks and visual capture", async () => {
  const { step } = await readScenario(template, "boot");
  expect(step).toEqual([
    {
      id: "player-joins",
      timeout: 15,
      wait_for: [{ server: '#game:GetService("Players"):GetPlayers() > 0' }],
      expect: [],
    },
    {
      id: "counter-syncs",
      timeout: 22,
      wait_for: [{ text: "Count 0", at: "PlayerGui.Counter.Panel.Count" }],
      expect: [],
    },
    { id: "counter-visible", timeout: 10, wait_for: [], expect: [], screenshot: "boot" },
  ]);
});

it("loads the starter's complete counter interaction", async () => {
  const scenario = await readScenario(template, "loop");
  const click = scenario.step.find((step) => step.click);
  expect(scenario.luau?.client).toBeTruthy();
  expect(scenario.step.find((step) => step.save)?.save).toEqual({
    before: { client: "displayed()" },
  });
  expect(click?.click).toBe("PlayerGui.Counter.Panel.Press");
  expect(click?.wait_for).toContainEqual({
    server: "saved.before + config.perPress",
    client: "displayed()",
  });
  expect(JSON.parse(JSON.stringify(scenario))).toEqual(scenario);
});

it("normalizes the historical movement, input and text defaults", async () => {
  const { settings, step } = await load(`settings = { players=1 }
[[step]]
id = "move"
goto = { to="Workspace.Nest Gate.Center" }
expect = [{text="Ready"}, {text_contains="Go"}]
[[step]]
id = "interact"
prompt = "Workspace.Nest Gate.Prompt"
[[step]]
id = "jump"
press = "Space"
[[step]]
id = "hold"
press = { key="F1", hold=0.5 }
[[step]]
id = "save"
save = { _x={client="state()"} }`);
  expect(settings).toEqual({ players: 1 });
  expect(step[0]).toMatchObject({
    goto: { to: "Workspace.Nest Gate.Center", offset: [0, 3, 0] },
    expect: [
      { text: "Ready", at: "PlayerGui" },
      { text_contains: "Go", at: "PlayerGui" },
    ],
  });
  expect(step[1]?.prompt).toBe("Workspace.Nest Gate.Prompt");
  expect(step[2]?.press).toEqual({ key: "Space", hold: 0.1 });
  expect(step[3]?.press).toEqual({ key: "F1", hold: 0.5 });
  expect(step[4]?.save).toEqual({ _x: { client: "state()" } });
});

it("preserves nested values, multiline Luau and distinct captures on the wire", async () => {
  const scenario = await load(`[luau]
server = '''
local function value()
  return {coins = {1, false}}
end
'''
[[step]]
id="set"
arrange = { client="script:SetAttribute('test',true)" }
[[step]]
id="check"
expect=[{server="value()",equals={coins=[1,false]}}]
screenshot="first"
[[step]]
id="move"
goto={to="Workspace.Pier",offset=[-2,3.5,0]}
[[step]]
id="finish"
screenshot="last"`);
  expect(scenario.luau?.server).toContain("\n  return");
  expect(scenario.step[0]?.arrange).toEqual({ client: "script:SetAttribute('test',true)" });
  expect(scenario.step[1]?.expect).toEqual([{ server: "value()", equals: { coins: [1, false] } }]);
  expect(scenario.step[2]?.goto?.offset).toEqual([-2, 3.5, 0]);
  expect(scenario.step.filter((s) => s.screenshot).map((s) => s.screenshot)).toEqual([
    "first",
    "last",
  ]);
  expect(JSON.parse(JSON.stringify(scenario))).toEqual(scenario);
});

it("keeps Bramble Bay's paired wait and expectation in the same step", async () => {
  const { step } = await readScenario(join(root, "benchmarks/bramble-bay/game"), "boot");
  expect(step[1]).toMatchObject({
    id: "hud-ready",
    wait_for: [{ text: "0 / 24", at: "PlayerGui.BrambleBay.Hud.Trust" }],
    expect: [{ server: expect.stringContaining("Pippin") }],
  });
});

it("preserves explicit false, zero and string values", async () => {
  const { step } = await load(`[[step]]
id = "compare"
expect = [{server="false", equals=false}, {server="0", equals=0}, {server="'ok'", equals="ok"}]`);
  expect(step[0]?.expect).toEqual([
    { server: "false", equals: false },
    { server: "0", equals: 0 },
    { server: "'ok'", equals: "ok" },
  ]);
});

it("normalizes the selected players and a standalone film for Studio", async () => {
  const duo = await load(`[settings]
players = 2
[[step]]
id = "record"
player = 2
film = { seconds = 1.5 }
[[step]]
id = "both"
player = 1
screenshot = "${"a".repeat(61)}"`);
  expect(duo).toMatchObject({
    players: 2,
    step: [
      { player: 2, film: { seconds: 1.5 }, timeout: 11.5 },
      { player: 1, screenshot: "a".repeat(61) },
    ],
  });
  expect(JSON.parse(JSON.stringify(duo))).toEqual(duo);
  const single = await load('[[step]]\nid="solo"\nfilm={ seconds=30 }');
  expect(single.players).toBeUndefined();
  expect(single.step[0]?.timeout).toBe(40);
});

it.each([
  "step = []",
  "players = 2\n" + valid + 'screenshot="both"',
  "[settings]\nplayers = 3\n" + valid + 'screenshot="both"',
  "[settings]\nplayers = 2\n" + valid + `screenshot="${"a".repeat(62)}"`,
  valid + "player=2",
  valid + "player=1.0",
  valid + "player=0",
  valid + "film={seconds=2}",
  '[[step]]\nid="solo"\nfilm={seconds=0.9}',
  '[[step]]\nid="solo"\nfilm={seconds=31}',
  '[[step]]\nid="solo"\nfilm={seconds=1}\ntimeout=1',
  '[[step]]\nid="solo"\nfilm={seconds=1}\nscreenshot="both"',
  '[[step]]\nid="a"\nfilm={seconds=1}\n[[step]]\nid="b"\nfilm={seconds=1}',
  "settings = { players = 2 }\n" + valid,
  "settings = { players = 1.0 }\n" + valid,
  "settings = { players = 1, device = 'phone' }\n" + valid,
  "luau = {}\n" + valid,
  "luau = { server = ' ' }\n" + valid,
  valid + valid,
  valid + '[[step]]\nid="empty"',
  valid + 'click="PlayerGui..Button"',
  valid + 'click="PlayerGui.Button"\nprompt="Workspace.Entry"',
  valid + 'prompt="Workspace. Buy"',
  valid + 'goto={to="Workspace.Here",offset=[1,2]}',
  valid + 'goto={to="Workspace.Here",offset=[1,nan,3]}',
  valid + 'goto={to="Workspace.Here",other=true}',
  valid + 'press="Left Shift"',
  valid + 'press={key="E",hold=0}',
  valid + 'press={key="E",hold=1}\ntimeout=1',
  valid + 'press="E"\ntimeout=0.1',
  valid + 'arrange={server="x()",client="y()"}',
  valid + "save={}",
  valid + 'save={end={server="value()"}}',
  valid + 'save={invalid-key={server="value()"}}',
  valid + 'save={both={server="value()",client="value()"}}',
  '[[step]]\nid="test"\nexpect=[{server="1",client="1"}]',
  valid + "wait_for=[]",
  valid + 'wait_for=[{server="true",client="true",equals=true}]',
  valid + 'wait_for=[{text="x",text_contains="x"}]',
  valid + 'wait_for=[{server="true",text="x",at="PlayerGui.Test"}]',
  valid + 'wait_for=[{server="  "}]',
  valid + 'wait_for=[{server="true",equals=2026-01-01}]',
  valid + 'wait_for=[{server="true",equals={a=[inf]}}]',
  valid + 'wait_for=[{server="true",equals=9007199254740993}]',
  valid + 'wait_for=[{server="true",equals=[{}]}]',
  valid + 'wait_for=[{server="true",equals=[[]]}]',
  valid + 'wait_for=[{text="x",at="PlayerGui..Label"}]',
  valid + 'screenshot="../boot"',
  valid + 'screenshot="a"\n[[step]]\nid="next"\nscreenshot="a"',
  valid + "timeout=0",
  valid + "timeout=nan",
  valid + "timeout=61",
  Array.from(
    { length: 6 },
    (_, index) => valid.replace("join", String(index)) + "timeout=60\n",
  ).join(""),
  valid + "timeout=2\ntimeout=3",
])("rejects malformed or unsupported TOML %s", async (body) => {
  await expect(load(body)).rejects.toThrow();
});

it("rejects oversized files before parsing TOML", async () => {
  await expect(load(valid + "#".repeat(65536))).rejects.toThrow(/64 KiB/);
});

it.each(["../boot", "boot.toml", "nul", "x\\boot", "boot:file", ""])(
  "rejects unsafe scenario name %s",
  async (name) => {
    await expect(readScenario(root, name)).rejects.toThrow(/slug/);
  },
);

it("rejects a linked scenarios directory", async () => {
  const folder = await fixture();
  await symlink(
    join(root, "packages/game-template/template/scenarios"),
    join(folder, "scenarios"),
    "junction",
  );
  await expect(readScenario(folder, "boot")).rejects.toThrow(/symbolic links/);
});
