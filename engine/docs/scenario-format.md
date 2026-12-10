# Scenario format

A scenario is a TOML 1.0 file with the extension `.toml`. The name of the scenario is the name of the file without the extension. The engine rejects a file with an unknown key.

[Why a scenario is a TOML file with a fixed set of steps](scenario-format-decision.md) explains the choices.

## Example

```toml
format = 1
summary = "The player locks the nest."

[luau]
server = '''
local player = game:GetService("Players"):GetPlayers()[1]
local world = require(game:GetService("ServerScriptService").TS.store).world
local function home()
	for _, nest in world().nests do
		if nest.owner.id == "player:" .. player.UserId then return nest end
	end
end
'''

[[step]]
id = "join"
wait_for = [{ server = "home() ~= nil" }]
expect = [{ server = "home().owner.coins", equals = 50 }]

[[step]]
id = "lock-nest"
click = "PlayerGui.NestRaid.NestPanel.Lock"
timeout = 5
wait_for = [
	{ server = "home().owner.lockUntil > workspace:GetServerTimeNow()" },
	{ text_contains = "Locked", at = "PlayerGui.NestRaid.NestPanel.Lock.LockStatus" },
]
expect = [{ server = "home().owner.lockReadyAt - home().owner.lockUntil", equals = 40 }]
```

## Top-level keys

| Key | Type | Required | Meaning |
|---|---|---|---|
| `format` | integer | yes | The version of the format. The only value is `1`. |
| `summary` | string | yes | One sentence that says what the scenario plays. |
| `settings` | table | no | See [Settings](#settings). |
| `luau` | table | no | See [Luau](#luau). |
| `step` | array of tables | yes | The steps, in the order of the replay. At least one. |

## Settings

| Key | Type | Default | Meaning |
|---|---|---|---|
| `players` | integer | `1` | The number of players. The engine accepts only `1`. |
| `device` | string | none | The simulated device. The engine accepts no value yet. |

## Luau

| Key | Type | Meaning |
|---|---|---|
| `server` | string | Luau that the engine puts before the server expressions and before each server `arrange` block. |
| `client` | string | Luau that the engine puts before the client expressions and before each client `arrange` block. |

The engine defines one variable before this code:

| Variable | Meaning |
|---|---|
| `saved` | A table of the values that earlier steps saved. See [`save`](#save). |

This code and every expression run again on each poll. Two rules follow, and the engine cannot enforce them:

- **The code only reads.** A helper that changes the game hides an `arrange` from the report.
- **The code does not yield.** A call such as `task.wait` or `WaitForChild` lets the game change during one observation.

The code can raise an error while the game starts. For example, `player.Character.Humanoid` raises an error until the character exists. See [Observations](#observations).

## Steps

Each `[[step]]` table has these keys:

| Key | Type | Required | Meaning |
|---|---|---|---|
| `id` | string | yes | The name of the step in the report. Lower-case letters, digits and hyphens. Unique in the file. |
| one action key | | no | At most one of `goto`, `click`, `press`, `prompt`, `arrange`, `screenshot`. See [Actions](#actions). |
| `wait_for` | array of tables | no | Expected results that the engine waits for. See [Expected results](#expected-results). |
| `expect` | array of tables | no | Expected results that the engine checks once. |
| `save` | table | no | Values to keep for later steps. See [`save`](#save). |
| `timeout` | number | no | Seconds, more than zero. The default is `10`. |

A step needs an action, or at least one entry in `wait_for`, `expect` or `save`.

The engine runs a step in this order:

1. It runs the action. The action has `timeout` seconds to finish.
2. It polls until every entry of `wait_for` is true in the same poll. The wait has `timeout` seconds from the end of the action. A step without `wait_for` has one poll.
3. In that same poll, it reads every entry of `expect` and every expression of `save`.

The engine stops the scenario at the first step that fails or does not finish. It reports the later steps as skipped.

## Instance paths

A path names an Instance by the names of its ancestors, with dots between them. The first name is one of these:

| First name | Instance |
|---|---|
| A service name, such as `Workspace` or `ReplicatedStorage` | That service |
| `PlayerGui` | The `PlayerGui` of the player |
| `Character` | The character of the player |

`PlayerGui.NestRaid.NestPanel.Lock` is the `Lock` button of the HUD. A name that contains a dot has no path.

## Actions

An action that does not finish gives the verdict INCONCLUSIVE. To get FAIL when a control is missing, state its presence as an expected result in an earlier step.

### `goto`

```toml
goto = { to = "Workspace.NestRaidWorld.Stall2", offset = [0, 3, 5] }
```

It teleports the character of the player. The server calls `PivotTo(CFrame.new(position + offset))` on the character. `position` is the `Position` of a part, the pivot of a model, or the `WorldPosition` of an attachment. `offset` is in studs in world axes, and its default is `[0, 3, 0]`.

The action does not finish when `to` or the character does not exist before the timeout.

### `click`

```toml
click = "PlayerGui.NestRaid.NestPanel.Lock"
```

It clicks the centre of a GUI element with simulated mouse input. The engine reads the position of the element from the client during the replay. The action finishes when the engine has sent the click. State the effect of the click in `wait_for`.

The action does not finish when, before the timeout, the element does not exist, is not visible, has no size, is a button that is not active, or is covered by another GUI element at its centre.

### `press`

```toml
press = "Space"
press = { key = "E", hold = 0.5 }
```

It presses a key with simulated keyboard input. The key is a name of `Enum.KeyCode`. `hold` is the time in seconds between the press and the release. Its default is `0.1`, and it must be shorter than the timeout.

### `prompt`

```toml
prompt = "Workspace.NestRaidWorld.Stall2.Buy"
```

It triggers a `ProximityPrompt` from the client. It aims the camera at the prompt and waits 0.7 s. It then calls `InputHoldBegin`, waits for the `HoldDuration` of the prompt plus 0.2 s, and calls `InputHoldEnd` when the prompt still exists. It then puts the camera back as it was. It does not press the key of the prompt.

The engine aims the camera because, in the `loop` scenario, a hold did nothing while the camera looked at another nest. The 0.7 s is a wait that worked in every replay so far. It is not a measured minimum.

The action does not finish when, before the timeout, the prompt does not exist, is not enabled, or the root part of the character is farther from the parent of the prompt than `MaxActivationDistance`. It also does not finish when the timeout is shorter than the hold plus 0.7 s.

### `arrange`

```toml
[step.arrange]
server = '''
local state = table.clone(world())
state.stalls = table.clone(state.stalls)
state.stalls[2] = { id = 2, stock = { kind = "offer", egg = "plain" } }
world(state)
'''
```

It runs a block of Luau once, in the server or in the client. The table has exactly one key, `server` or `client`. Use it to force a state that no player action can force. The report gives the number of `arrange` steps of the scenario.

The action does not finish when the block raises an error or runs longer than the timeout.

### `screenshot`

```toml
screenshot = "deposit"
```

It saves a PNG file of the Studio viewport under this name. The name has lower-case letters, digits and hyphens.

The action does not finish when the frame has fewer than 16 different colours, because such a frame is blank.

## Expected results

`wait_for` and `expect` are arrays of tables. Each table is one expected result of one of these kinds:

| Keys | True when |
|---|---|
| `text`, optional `at` | A visible text element shows exactly this text. |
| `text_contains`, optional `at` | A visible text element shows a text that contains this text. |
| `server` | The Luau expression is truthy in the server. |
| `server`, `equals` | The value of the Luau expression in the server equals the TOML value. |
| `client` | The Luau expression is truthy in the client. |
| `client`, `equals` | The value of the Luau expression in the client equals the TOML value. |
| `server`, `client` | Both Luau expressions have the same value. Only in `wait_for`. |

An entry of `wait_for` is an expected result with a deadline. The engine waits until it is true. An entry of `expect` is an expected result that the engine checks once, in the first poll where every entry of `wait_for` is true. Use `wait_for` for a state that takes time to arrive, such as a replicated value or a rendered text. Use `expect` for a value that must be right the first time it is observed, such as the price of a purchase.

An expression is one Luau expression, not a block. Put longer logic in a function of the `[luau]` table and call the function.

### Text

`at` is the path of the element to search, with its descendants. Its default is `PlayerGui`. The engine searches `TextLabel`, `TextButton` and `TextBox` elements under a `ScreenGui`. It compares the `ContentText` of an element, with the case of each letter.

A text element is visible when all of these are true:

- The element and every ancestor up to the `ScreenGui` have `Visible` set, and the `ScreenGui` is enabled.
- The `TextTransparency` of the element is less than 1.
- The centre of the element is inside the viewport, and inside every ancestor that clips its descendants.

The engine does not test whether another element covers the text. It does not read a text in a `BillboardGui` or a `SurfaceGui`.

### Observations

In one poll, the engine makes one call to the server and then one call to the client. Each call runs the `[luau]` code of its side once, and then every expression of the step for that side, in the order of the file. A call does not yield, so all its values come from one state of the game. The engine keeps no value from an earlier poll.

The two calls of a poll are a few milliseconds apart. A `server` and `client` comparison therefore reads two moments, which is why it exists only in `wait_for`.

Each expression gives one of three observations:

| Observation | When |
|---|---|
| True | The expression is truthy, or its value equals the value it is compared with. |
| False | The expression is `false` or `nil`, or its value differs. |
| Error | The `[luau]` code or the expression raises an error, or the value has a type that cannot be compared. |

During a wait, the engine polls again after a false observation and after an error. At the timeout, the last poll decides. A false observation gives FAIL. An error gives INCONCLUSIVE, because the engine observed nothing about the game. In `expect`, a false observation gives FAIL and an error gives INCONCLUSIVE.

To get FAIL for a missing value, write an expression that is false without it. `carrying() ~= nil` is false when the player carries nothing. `carrying().kind == "plain"` raises an error.

### Values

A value for `equals`, for a `server` and `client` comparison, or for `save` is a boolean, a finite number, a string, an array of values, or a table of values with string keys. Any other value gives an error. An integer in the file is between -2^53 and 2^53, because a Luau number holds no larger integer exactly.

Two values are equal when they have the same type and content. `1` equals `1.0`. Arrays are equal element by element, and tables key by key. A string never equals a number.

An `equals` value cannot be an empty array or an empty table, because Luau has one empty table for both. Write `#list == 0` for an empty list.

A truthy test accepts any Luau value.

### Timing

The engine polls every 100 ms, and the first poll starts at once. Polls do not overlap. A poll that starts before the timeout counts, even when it ends after it.

## `save`

```toml
save = { before = { server = "{ coins = home().owner.coins, tick = world().nextIncomeAt }" } }
```

Each key is a name, and each value is a table with one key, `server` or `client`, that holds a Luau expression. The engine reads the expressions in the poll that passes the step, so the saved values and the expected results come from the same state. The expressions see the values that earlier steps saved. The engine stores all values of a step together when the step passes.

Later expressions and `arrange` blocks read the values as `saved.before.coins`, in the server and in the client. A later `save` of the same name replaces the value.

The step does not finish when an expression of `save` gives an error.

## What the verdict says

The engine applies the first row that matches.

| Event | Verdict |
|---|---|
| The file is not valid, or it asks for a setting that the engine does not support | INCONCLUSIVE |
| The engine cannot prove that the played place holds the current build | INCONCLUSIVE |
| An expected result is false | FAIL |
| The server or the client logs an error during the playtest | FAIL |
| An action or a `save` does not finish, or an observation gives an error | INCONCLUSIVE |
| Studio stops, a tool of Studio fails, or the engine cannot read both consoles to the end | INCONCLUSIVE |
| The playtest or Studio does not stop when the engine stops it | INCONCLUSIVE |
| None of the above: every step finished, and every expected result is true | PASS |
