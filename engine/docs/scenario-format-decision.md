# Why a scenario is a TOML file with a fixed set of steps

This page records the decision of 10 December 2026 on the scenario format, with the options that lost. The [scenario format reference](scenario-format.md) describes every key.

## What a scenario has to do

The plan sets five requirements:

- A scenario is a file in the game repository that describes a replayable playtest.
- A step goes to a location, clicks an element, presses a key or waits for a text.
- An expected result is a visible text, a server state or the absence of script errors.
- The settings are the number of players and the simulated device.
- A scenario names a UI element by its instance path, never by coordinates.

The plan also says that only the engine gives a verdict. So a scenario states what must be true, and it never decides whether the replay passed.

The two scenarios of phase 0 added four requirements that the plan does not list. `trials/scenarios/loop.ts` needs each of them:

- **A read of the game state.** The scenario reads the Charm store of the server through `require`. No generic step can know the shape of that store.
- **A forced state.** The stall offers a random egg. The scenario sets the offer, or the purchase costs a different price on each replay.
- **A value kept between two steps.** The scenario reads the wallet, sells an egg, and compares the new wallet with the old one.
- **A comparison between the server and the client.** The scenario checks that the HUD shows the wallet of the server, while the wallet changes every second.

## The decision

A scenario is one TOML file. It holds an ordered list of steps. Each step has at most one action from a fixed set, and two lists of expected results.

- **The engine owns the control flow.** It runs the steps in order, waits for each expected result until a timeout, and stops at the first step that fails. A scenario has no loop, no branch and no error handler.
- **The file owns the knowledge of the game.** An expected result on a state is a Luau expression that the engine evaluates in the server or in the client of the playtest. A `[luau]` table holds helper code that the engine puts before the expressions.
- **`wait_for` holds the expected results that take time, and `expect` holds those that must be right at once.** The engine polls until every entry of `wait_for` is true, and checks `expect` once in that same poll. A scenario never sleeps for a fixed time.
- **A false result and an error are different observations.** An expression that is false at its deadline gives FAIL. An expression that raises an error gives INCONCLUSIVE, because the engine saw nothing about the game.
- **The actions are `goto`, `click`, `press`, `prompt`, `arrange` and `screenshot`.** `click` and `prompt` take an instance path. The engine computes the click coordinates during the replay.
- **`arrange` is the only action that runs free Luau.** It forces a state that no player action can force, such as the offer of a stall. The report counts the `arrange` steps of a scenario, so a reviewer sees how much of the game the scenario bypassed.
- **`save` keeps a value for later steps.** Later expressions read it from the `saved` table.
- **An expected result with a `server` key and a `client` key compares both sides.** The engine reads both values in the same poll and passes when they are equal. The two reads are a few milliseconds apart, so the format allows this comparison only in `wait_for`.
- **The engine rejects what it does not support.** A scenario with two players, a simulated device or an unknown key does not run. The engine never ignores a setting, because a verdict on other settings than the stated ones is false evidence.

The absence of script errors is not a key of the format. The engine checks it on every replay, and a scenario cannot turn the check off.

## Rejected options

| Option | Why it lost |
|---|---|
| TypeScript files that call an API of the engine, as `trials/scenarios/` does today | The engine is a Rust program. It would have to start Node.js and expose its functions to the script. A script can also catch an error, retry without a limit, or compute its own result, so the engine can no longer say which expected result failed. The engine cannot list the steps of a script without running it. |
| Luau files that the engine runs itself, with an embedded Luau | Same control problem as TypeScript. The scenario would also hold Luau that runs in the engine and Luau that runs in Studio, in the same file and with different globals. |
| Luau files that run inside the playtest | One script cannot run in the server and in the client. A runner inside the game dies with the game, so a crash gives no report. It also puts scenario code in the place, and the place then differs from the build. |
| Specs in `games/nest-raid/src`, compiled into the place | `AGENTS.md` forbids scenario code in the game. A place that holds test code is not the place that ships. |
| Text in natural language that an agent interprets | An agent would judge the result. The first principle of the plan is that a tool decides. |
| Recorded input with coordinates and times | The plan forbids coordinates. A recording breaks when a panel moves by one pixel or a frame takes longer. |
| A format with no Luau at all | The `loop` scenario reads a store that only the game knows. A step set large enough to replace Luau would be a second language. |
| YAML | Its type rules change values without a warning, such as `no` read as `false`. Indentation carries the structure, and a multi-line Luau block makes an indentation error likely. The Rust crate `serde_yaml` is no longer maintained. |
| JSON | It has no multi-line string, so every Luau block would be one escaped line. |

## Smaller choices

- **TOML has literal multi-line strings.** Luau between `'''` needs no escape. The repository already uses TOML in `rokit.toml` and `bunfig.toml`.
- **One action per step.** The report then names the action that did not finish by the id of its step.
- **A step that cannot finish is not a failed step.** The plan gives FAIL when an expected result is false, and INCONCLUSIVE when the scenario did not finish. A missing button stops the action of a step, so the verdict is INCONCLUSIVE. A button that does nothing leaves an expected result false, so the verdict is FAIL. A scenario that wants FAIL for a missing button states the presence of the button as an expected result.
- **A wait that times out is a false expected result.** The plan lists "waits for a text" among the steps. The format treats the awaited state as an expected result with a deadline, so a text that never shows gives FAIL and not INCONCLUSIVE. The prototype did the same.
- **`expect` exists because a wait can hide a wrong first value.** A purchase that charges 30 coins and then gives 5 back shows 25 coins in the end. A wait for 25 coins passes. A wait for the carried egg, with one check of the wallet in the same observation, fails. The review of this format by a second model found the gap.
- **All expressions of one side run in one call.** Two expressions of the same poll then read the same state, and a comparison of two values does not straddle an income tick.
- **Luau in a scenario is trusted.** An expression can call any function of the game, so it can change the game. The engine cannot prevent it. The rule is that expressions only read and never yield, and that `arrange` is the only place for a change.
- **`prompt` triggers a `ProximityPrompt` through its own API.** The engine first checks that the prompt is enabled and that the character stands in range. It also aims the camera at the prompt during the hold, because the hold did nothing in `loop` while the camera looked elsewhere. `press` sends the real key when a scenario needs it.
- **`goto` teleports the character.** Walking takes seconds for each move and needs a path around obstacles. A scenario that must prove a walk can use `press`.
- **No step waits for a duration.** A scenario waits for a state. A fixed delay is either too short on a slow run or wasted on a fast one.
- **`equals` compares a value with a TOML value.** The report can then show the expected value and the observed value. An expression without `equals` passes when it is truthy.
- **The first line is `format = 1`.** A later engine can read old files or refuse them by name.

## What the format does not cover yet

- **More than one player.** `settings.players` exists, and the engine accepts only `1`. robloxstudio-mcp has a multi-client playtest that no trial has run.
- **A simulated device.** `settings.device` exists, and the engine accepts no value. robloxstudio-mcp has a device simulator that no trial has run.
- **A path with a dot in a name.** A path splits on dots.
- **A walk.** `goto` teleports.

## Cost of a change

Two scenarios use the format today. A change of format costs the port of these two files, so the decision is cheap to reverse now. The cost grows with each scenario that a feature adds.
