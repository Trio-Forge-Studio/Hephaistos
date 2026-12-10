# Hephaistos

Hephaistos is a Windows app for building Roblox games with coding agents. Its job is to let an agent verify its own work. The agent builds the game, syncs it to Roblox Studio and reads the evidence, and no person clicks in Studio.

The project is in phase 0. This phase runs trials on the tools that Hephaistos relies on, before any part of the app exists.

## Layout

| Folder | Content |
|---|---|
| `game/` | Nest Raid, a small roblox-ts game. Every trial runs against it, and it grows with each part of Hephaistos. |
| `trials/` | The phase 0 trials. Each trial is one script that runs its checks and gives a verdict. |
| `trials/scenarios/` | Scenarios that play the game in a hidden Studio. |

## Requirements

- Windows, with Roblox Studio installed and signed in
- [Node.js](https://nodejs.org) 24.12 or later
- [Bun](https://bun.com)
- [Rokit](https://github.com/rojo-rbx/rokit)

## Install

```sh
cd game
bun install
rokit install

cd ../trials
bun install
```

Every tool has a fixed version, in `game/package.json`, `game/rokit.toml` and `trials/package.json`.

## The game

Nest Raid is a small game about eggs. Six nests stand in a ring around a hatchery. A player buys an egg at a stall, carries it home, and the egg then pays coins every second. A player can also steal an egg from another nest and lock their own nest for 20 seconds. Two nests belong to bots, so one player alone has something to steal.

The game exists to give the trials something real to measure. It uses the libraries that Hephaistos plans for every game.

| Job | Library | Version |
|---|---|---|
| Compiler | roblox-ts | 3.0.0 |
| Framework | Flamework | 1.3.2 |
| Networking | Tether | 1.4.21 |
| State | Charm, with charm-sync | 0.11.1 and 0.4.1 |
| UI | Vide, with vide-charm | 0.6.1 and 0.4.1 |
| Motion | Ripple, with vide-ripple | 0.10.2 |
| Cleanup | Janitor | 1.18.3-ts.0 |
| Saves | ProfileStore, from the npm package `@rbxts/profile-store` | 1.0.3 |

The code keeps four properties:

- **One store owns the game state.** A Charm atom on the server holds the world, and charm-sync sends it to each client through a Tether message.
- **One pure module holds the rules.** `game/src/shared/rules.ts` takes a world and a command and returns the next world. It touches no Instance and no clock.
- **An egg has exactly one location.** It is in a slot of a nest or in the hands of a player, never both.
- **One service knows the save library.** `game/src/server/saves-service.ts` loads the save of a player who arrives and writes it when it changes. The library sits behind an adapter in `game/src/server/saves/`.

A player keeps their coins and the eggs in their nest from one visit to the next. In a Studio playtest, the saves stay in memory and end with the playtest.

The game builds every Instance in code and uses no asset.

## Scenarios

A scenario plays the game in a playtest of a hidden Studio and checks what happens.

```sh
cd trials
node play.ts loop           # starts a hidden Studio, plays, stops Studio
node play.ts loop --keep    # leaves the session running for the next play
```

A scenario is a file in `trials/scenarios/`. It drives the running game from outside, with Luau that robloxstudio-mcp runs in the server or in the client of the playtest. The game holds no scenario code. A play fails when a step fails or when the game logs an error.

| Scenario | What it plays |
|---|---|
| `boot` | Both sides start, and the HUD shows the 50 coins that the server sent. |
| `loop` | One player buys an egg, places it, earns its income, steals an egg from a bot, locks the nest and sells an egg. |

The `loop` scenario triggers the two prompts from the client and clicks the two buttons with simulated mouse input. It reads the result from the server store.

A first play of `loop` takes 32 to 35 s before Studio stops, and 20 s of that is the start of Studio. On a kept session, `loop` took 15 s and 19 s in two plays, and `boot` takes 8 to 10 s. A play fails when the playtest does not stop, or when Studio still runs after a play that started it. Studio uses 6.3 to 6.5 GB of memory during a playtest of this game.

## Trial E1, the Studio loop

E1 checks that an agent can use Roblox Studio with no person at the keyboard. [rbx-forge](https://github.com/christopher-buss/rbx-forge) starts Studio with hidden windows and connects [Rojo](https://rojo.space) to it. [robloxstudio-mcp](https://github.com/Chrrxs/robloxstudio-mcp) then reads and controls that Studio.

```sh
cd trials
node e1.ts setup    # once: installs the robloxstudio-mcp plugin and does one visible run
node e1.ts          # three hidden runs from a cold start, then the verdict
```

During the setup run, accept the prompts that Studio shows. Close every Roblox Studio before a run.

Each run does these checks in order. A check is INCONCLUSIVE when a check it needs did not pass.

| Check | What it proves | How the script observes it |
|---|---|---|
| `preflight` | The run starts clean. | No Studio runs, no rbx-forge session runs, and the plugin of the fixed version is installed. |
| `hidden-start` | rbx-forge starts a hidden Studio. | `forge status` reports Studio as open, started by forge and hidden, and no Studio window is visible. |
| `auto-connect` | Rojo connects without a click. | `forge up --studio` returns after the first sync and prints no line of type `warning`. |
| `mcp-connects` | robloxstudio-mcp works in a hidden Studio. | Exactly one Studio registers with the server. |
| `edit-arrives` | An edit reaches Studio. | The script creates, changes and deletes a TypeScript file, and reads the result back from the script in Studio. |
| `screenshot-edit` | A hidden Studio gives a real frame. | The screenshot has at least 16 different colours. |
| `screenshot-play` | A playtest runs and gives a real frame. | The game prints its server message, and the screenshot has at least 16 different colours. |
| `clean-stop` | `forge down` leaves nothing behind. | No Studio process, no Rojo process, no lock file and no session remain. |
| `stayed-hidden` | Nobody had to click. | The script samples the Studio windows four times per second, and none shows after the launch. |
| `quiet-launch` | The launch does not disturb the person at the computer. | No Studio window shows during the launch, and none takes the keyboard focus. |

E1 passes when every check except `screenshot-play` and `quiet-launch` passes in all three runs. The script reports those two checks without counting them.

The script writes its result and its screenshots to `trials/results/`, which git ignores.

### Result on 9 December 2026

E1 passed in three hidden runs out of three, on one Windows 11 laptop with 15.4 GB of memory.

| Tool | Version |
|---|---|
| Roblox Studio | 0.750.0.7502041 |
| rbx-forge | 2.4.1 |
| Rojo | 7.7.1 |
| robloxstudio-mcp | 3.6.0 |
| roblox-ts | 3.0.0 |
| Node.js | 24.14.0 |
| Bun | 1.4.5 |

| Measurement | Value |
|---|---|
| `forge up --studio`, from a closed Studio to a synced hidden Studio | 16 to 17 s |
| A new or changed TypeScript file, from the write to the script in Studio | 1.5 to 1.6 s |
| A deleted TypeScript file, from the delete to the script gone in Studio | 0.8 s |
| `forge down`, from the command to no process left | 2 s |
| Memory of the hidden Studio with this game open, as working set | 5.6 GB |
| Memory of the same Studio during a playtest, as working set | 6.2 GB |

Both screenshots came from `CaptureService` inside Studio. The capture of the Studio window by the operating system, which robloxstudio-mcp keeps as a fallback, was not needed.

The trial found two limits:

- **A Studio update breaks the launch.** Studio updates itself when it starts. The process that rbx-forge launched then exits, and `forge up --studio` fails with `studio_launch_failed`. The Roblox installer reopens Studio afterwards, visible and with no Rojo server.
- **The launch is not silent.** `quiet-launch` failed in every run. The splash screen shows for about 3 seconds and the main window for about 2 seconds, and the main window takes the keyboard focus. After the launch, no window shows.

E1 ran again on 10 December 2026, with Nest Raid as the game. Its three runs passed, and `quiet-launch` failed in each of them as before. No run met a Studio update, so the code that waits for the installer has never run.

## Trial E2, the compiler and the libraries

E2 checks that standard roblox-ts with Flamework 1 builds a small game with Tether, Charm and Vide, and measures what a build costs.

```sh
cd trials
node play.ts loop        # the game builds and runs
node e2.ts               # the build measurements, five runs of each kind
node e2.ts --copies 40   # the same for a larger game
node e2.ts --profile     # where the time of one full build goes
```

`e2.ts` refuses to run while Roblox Studio is open, because Studio takes CPU time from the compiler. With `--copies`, it first copies the source of the game into `src/shared/bulk` that many times, and removes the copies at the end. The copies compile and never run.

### Result on 10 December 2026

E2 passed. The game builds and runs, and the `loop` scenario passed three times from a cold start.

Each time below is the median of five runs with the range, on a Ryzen 9 5900HS with 15 GB of memory, with Studio closed and the CPU under 10 % before the run.

| Measurement | The game, 14 files | With 10 copies, 154 files | With 40 copies, 574 files |
|---|---|---|---|
| Lines of TypeScript | 1,042 | 11,462 | 42,722 |
| Full build | 2.95 s (2.91 to 3.32) | 5.99 s (5.94 to 6.99) | 14.58 s (13.88 to 14.93) |
| Peak memory of a full build | 451 MB | 598 MB | 998 MB |
| Build with nothing changed | 1.82 s (1.81 to 2.16) | 2.34 s (2.24 to 2.55) | 3.44 s (3.40 to 3.54) |
| Rebuild in watch mode, edit of a file that nothing imports | 0.69 s (0.67 to 0.76) | 0.94 s (0.87 to 1.08) | 1.49 s (1.45 to 1.53) |
| Rebuild in watch mode, edit of the file that the most files import | 1.35 s (1.33 to 1.44) | 3.13 s (2.89 to 3.40) | 8.10 s (7.81 to 9.22) |
| Peak memory of the watch-mode compiler | 986 MB | 1,300 MB | 2,418 MB |
| An edit, then `forge status --wait` | 2.31 s (2.29 to 2.76) | 4.11 s (3.91 to 4.14) | 8.72 s (8.70 to 9.74) |

How to read these numbers:

- **A build costs about 3 s plus 21 ms per file.** The three sizes fit that line.
- **TypeScript itself is the limit.** In two profiles of a full build, the code of the TypeScript package takes 59 % and 63 % of the sampled time for the game, and 71 % and 72 % with 40 copies. roblox-ts takes 4 % and 10 %. With 40 copies, the profile counts 1.5 % and 2 % for the Flamework transformer, and the type queries that it sends to TypeScript count as TypeScript. These shares depend on where the repository is. In a copy under the Windows temp folder, the code of Node.js itself took twice the share, and TypeScript took 44 % and 63 %. The trial did not look for the cause. The compiler runs its JavaScript on one thread. A full build of the game still used 5.5 s of processor time in 3 s, because Node.js collects garbage and compiles code on other threads. The trial did not run with fewer cores, so it does not say what a core is worth.
- **The larger games are synthetic.** Each copy holds the same code, and every copy imports the shared files of the original. An edit of the most imported file therefore rebuilds every copy, which is the worst case.
- **Each rebuild was checked.** A build counts only when the compiler reports no error and the new line is in the Luau file.

### What the libraries needed

The versions in the table above work together. Four things did not work at the first try:

- **Tether needs `@rbxts/destroyable` 1.0.9.** With version 1.0.11, Tether fails at start with `attempt to index nil with 'constructor'`. `package.json` fixes the version with an override.
- **The Tether serializer rejects one type of the world.** Flamework reports `Unknown type 'player:${number}'` for the id of a player. The message that carries the charm-sync payload declares it as `unknown`, and Tether then sends it as it is.
- **Flamework needs a clean build after it is added.** It reports `Flamework cannot be built in a dirty environment` until the old `tsbuildinfo` file is gone. `tsconfig.json` also lists `node_modules/@flamework` in `typeRoots`.
- **Janitor has a different version name on npm.** Version 1.18.3 is published as `1.18.3-ts.0`.

## Trial E3, the tests

E3 looks for a way to run Jest tests that gives a JSON report in a few seconds. The same specs for the rules of the game run in two ways:

- **Inside ree.** [ree](https://github.com/Anime-Vanguards/roblox-engine-emulator) emulates the Roblox engine outside Studio. Its `--load-module` flag lets Jest Lua load the test modules.
- **In a hidden Studio.** [jest-roblox](https://www.npmjs.com/package/@isentinel/jest-roblox) starts its own Studio for each run, runs the specs there and closes it.

```sh
cd trials
node e3.ts    # compiles the game, then five runs in ree and three in Studio
```

The specs are in `game/src/shared/rules.spec.ts`, next to the module they test. `test.project.json` gives them to both runners. The Rojo project of the game leaves them out, so the place of the game holds no spec.

A run counts when its report lists every test of the spec file by name and none failed. A way passes when every run passes and its median is 5 s or less.

### Result on 10 December 2026

E3 passed, with ree. The spec file held 15 tests on that day.

| Way | Runs that passed | Median | Range |
|---|---|---|---|
| ree 0.20.0 | 5 of 5 | 0.17 s | 0.17 to 0.18 s |
| jest-roblox 0.4.12 in a hidden Studio | 3 of 3 | 16.87 s | 16.40 to 16.97 s |

Each time runs from the start of the command to a parsed report. The compile is not in it. In watch mode, the compile adds about 1 s after an edit, as trial E2 measured. No trial measured the time from an edit to a test report as one number.

- **The start of Studio is the cost of the second way.** Inside Studio, the suite itself takes 0.1 to 0.4 s.
- **A failed test points to a Luau line.** With one test changed to fail, both ways report the same Jest message and `ReplicatedStorage.TS.rules.spec:122`. Standard roblox-ts writes no source map, so neither way can name the TypeScript line.
- **ree exits with 0 when a test fails.** The exit code only says that ree ran. `e3.ts` reads the report to decide.
- **jest-roblox adds a plugin to the Studio plugins folder.** `e3.ts` removes it after its runs and checks that the three other plugins did not change.
- **ree has a GPL licence.** The trial starts its binary and holds none of its code.

## Trial E4, memory

E4 measures what Roblox Studio costs in memory, to know how many Studios can run at once on the laptop.

```sh
cd trials
node e4.ts                             # one Studio: closed, open and hidden, in a playtest
node e4.ts --second ../../other/game   # then a second hidden Studio from another worktree
```

Each state rests for 20 s, and the script then takes the median of five readings. With `--second`, it reads the memory every two seconds and stops the second Studio when the available memory stays under 600 MB for three readings.

### Result on 10 December 2026

One Studio fits on the laptop, and a second one does not.

These are the values of five runs, on 15.4 GB of memory with the usual apps open. Two of the runs started a second Studio, and the script stopped it both times. The result file of the second of them holds the readings. The result file of the first only says that the second Studio did not start, because the script did not record its own stop yet.

| State | Available memory | Working set of Studio | Private memory of Studio |
|---|---|---|---|
| No Studio | 8.9 to 9.7 GB | | |
| One Studio, open and hidden | 2.9 to 3.6 GB | 5.5 to 5.6 GB | 2.7 to 3.0 GB |
| One Studio in a playtest | 2.2 to 2.8 GB | 6.3 GB | 3.6 to 3.7 GB |
| A second Studio starts next to the playtest | 0.4 GB after 11 s | 1.7 GB and rising | |

- **One Studio takes 6 GB of available memory.** The rbx-forge session with its watch-mode compiler and Rojo is part of that figure.
- **A second Studio runs out of memory while it starts.** The process of the second Studio appeared 6.5 s after the launch command. At 11 s, the available memory was at 0.4 GB, and the second Studio held 1.7 GB of the 5.5 GB that an open Studio needs. The script stopped it at 15 s.
- **The limit of one Studio covers jest-roblox too.** It starts its own Studio, so it needs the same slot as a playtest.
- **The trial did not go further.** Windows may page memory out and let both Studios run slowly. The script stops before that, because the laptop also runs the agents.
- **The first Studio stayed fast until then.** It answered a Luau call in 3 to 4 ms and took a screenshot in about 1 s in every state.

The trial did not measure the Studio that jest-roblox starts for tests. Trial E3 made that less important, because ree runs the tests with no Studio.

## Trial E5, saves

E5 checks that a save library can load, save and release a profile outside Studio. If it can, save code gets tests that need no Studio. The trial runs two libraries, each behind the same adapter:

- **ProfileStore.** [ProfileStore](https://github.com/MadStudioRoblox/ProfileStore) comes from the npm package `@rbxts/profile-store` 1.0.3. The game uses this library.
- **DataForge.** [DataForge](https://pepeeltoro41.github.io/dataforge) comes from the npm package `@rbxts/dataforge` 0.4.1. Only the trial uses it.

```sh
cd trials
node e5.ts    # compiles the game, then three runs of each adapter in ree
```

Each run is a new server run of ree with an empty store. The harness `game/test/run-e5.luau` works through the adapter. It loads the profile of a new player, writes a changed save, releases the profile, loads it again and reads the save back. ree emulates `DataStoreService` in memory, and both libraries write to it as they do on a Roblox server. The trial passes when both adapters do every step.

### Result on 10 December 2026

E5 passed.

| Library | Runs that passed | Median | Second load of a held profile |
|---|---|---|---|
| ProfileStore, npm package 1.0.3 | 3 of 3 | 108 ms | Refused |
| DataForge 0.4.1 | 3 of 3 | 108 ms | Refused |

Each time runs from the start of ree to a checked report. The compile is not in it.

- **Both libraries run in ree with no change.** Each one wrote a record to the emulated `DataStoreService` and read it back after a release.
- **The trial proves less than a Roblox server does.** One ree process holds the store in memory. So the trial does not cover a profile that another server holds, a server that crashes, the limits of the real data stores, a Roblox service that answers slowly while a profile loads, or a save that outlives the server.
- **No test makes a player leave and join again.** Two Jest specs cover the rules of a save, and the `loop` scenario passes with the saves service on. The path from the service to a restored nest has no test of its own.
- **The npm package of ProfileStore holds an old copy of the library.** A third party publishes the package, and its last release is from November 2024. Its copy lacks the three changes that ProfileStore made to its code since the first release of the package. Two are from 29 October 2024. The third is from 25 March 2025, and it stops a `MessagingService` call from blocking.
- **DataForge is three months old.** Its first npm release is from 2 September 2026.
- **Each adapter uses its own store name.** A later change of library needs a migration of the saves.

The saves service makes three choices:

- **A player gets a nest only after their save loads.** If the load fails, the service kicks the player with a message that asks them to join again. Nobody plays on an empty save that could replace the real one.
- **A save holds the coins and the kind of egg in each slot.** It leaves out an egg in the hands of a player. So a player who leaves loses an egg that they bought and did not place yet, and an egg that a thief carries away from their nest at that moment.
- **In Studio, ProfileStore uses its mock store.** A playtest never touches a real data store.

## Ownership

- rbx-forge is the only program that starts and stops Studio. The trial never calls `manage_instance` of robloxstudio-mcp.
- The trial script starts the robloxstudio-mcp server and stops it when the run ends.
- The script gives the verdict from what it observes. No agent judges the result.

robloxstudio-mcp installs a Studio plugin that can run any Luau. The plugin loads in every place that Studio opens on the computer, and it acts only while its server runs.
