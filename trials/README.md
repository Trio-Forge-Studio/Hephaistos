# Trials

Each trial of phase 0 is one script in this folder. It runs its checks, writes its result to `trials/results/` and gives a verdict. Run every command below from the root of the repository.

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

A first play of `loop` takes 32 to 35 s before Studio stops, and 20 s of that is the start of Studio. On a kept session, `loop` took 15 s and 19 s in two plays, and `boot` takes 8 to 10 s. A play fails when the playtest does not stop, or when Studio still runs after a play that started it. Studio holds about 2.9 GB as working set during a playtest of this game, as trial E4 measured.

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

The two memory values include about 3.4 GB of an oversized NVIDIA shader cache that the driver mapped into Studio. Trial E4 explains it and gives the values without it.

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

E2 passed. The game builds and runs, and the `loop` scenario passed three times from a cold start. Each play had one client. [Trial E7](#trial-e7-a-raid-between-two-clients) later ran the same libraries with two clients in ree.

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

The specs are in `games/nest-raid/src/shared/rules.spec.ts`, next to the module they test. `test.project.json` gives them to both runners. The Rojo project of the game leaves them out, so the place of the game holds no spec.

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
- **ree exits with 0 when a test fails, unless the harness raises an error.** The harness of Nest Raid does not raise, so `e3.ts` reads the report to decide. The harness of the game template raises, and ree then exits with 1.
- **jest-roblox adds a plugin to the Studio plugins folder.** `e3.ts` removes it after its runs and checks that the three other plugins did not change.
- **ree has a GPL licence.** The trial starts its binary and holds none of its code.

## Trial E4, memory

E4 measures what Roblox Studio costs in memory, to know how many Studios can run at once on the laptop.

```sh
cd trials
node e4.ts                             # one Studio: closed, open and hidden, in a playtest
node e4.ts --second ../../other/games/nest-raid   # then a second hidden Studio from another worktree
```

Each state rests for 20 s, and the script then takes the median of five readings. With `--second`, it reads the memory every two seconds and stops the second Studio when the available memory stays under 600 MB for three readings.

The script also prints the size of the NVIDIA shader cache on disk, and it splits the working set of each Studio by where its pages come from: private memory, images (the exe and dll files) and mapped files. It names the mapped file that holds the most memory. `lib/working-set.ps1` reads that split from the page list of the process.

### Result on 11 December 2026

Two Studios fit on the laptop, both in a playtest.

These are the values of two runs with `--second`, on 15.4 GB of memory with the usual apps open. The NVIDIA shader cache held 2.7 GB on disk, after the files of Studio had been deleted.

| State | Available memory | Working set of each Studio | Private memory of each Studio |
|---|---|---|---|
| No Studio | 8.8 to 9.0 GB | | |
| One Studio, open and hidden | 6.2 to 6.4 GB | 2.1 to 2.2 GB | 2.7 to 2.9 GB |
| One Studio in a playtest | 5.4 to 5.8 GB | 2.8 to 2.9 GB | 3.6 to 3.7 GB |
| First in a playtest, second open | 3.0 to 3.2 GB | 2.8 to 2.9 GB and 2.2 GB | 3.6 to 3.7 GB and 2.7 to 2.9 GB |
| Both in a playtest | 2.3 to 2.7 GB | 2.8 to 2.9 GB | 3.6 to 3.7 GB |

- **One Studio takes 2.5 to 2.6 GB of available memory when open, and 3.2 to 3.4 GB in a playtest.** The rbx-forge session with its watch-mode compiler and Rojo is part of that figure.
- **The working set of Studio is its own memory.** Private pages hold 2.0 to 2.8 GB of it, images 0.16 to 0.18 GB, and mapped files under 10 MB.
- **Two Studios in a playtest leave 2.3 to 2.7 GB available.** The available memory never went under 2.2 GB while the second Studio ran, so the guard never stopped it.
- **Both Studios stayed fast.** The first one answered a Luau call in 2 to 4 ms and took a screenshot in 0.65 to 1.2 s in every state.

The trial did not measure the Studio that jest-roblox starts for tests. Trial E3 made that less important, because ree runs the tests with no Studio.

### Why the result of 10 December was wrong

On 10 December, five runs found that one Studio took 6 GB of available memory, with a working set of 5.5 GB when open and 6.3 GB in a playtest. A second Studio drove the available memory to 0.4 GB within 11 s, and the script stopped it.

The split of the working set showed that 3.4 GB of those 5.5 GB came from one mapped file, `%LOCALAPPDATA%\NVIDIA\DXCache\3039a9d963b1de42.nvph`. That file is the DirectX shader cache that the NVIDIA driver keeps for Studio. It had grown to 8 GB since September, over many launches and weekly updates of Studio. The driver maps the whole file into Studio and reads 3.4 GB of it at the start. Each Studio that runs beside it gets the next file, such as `…de43`, which had grown to 2 GB. These files together held 11.25 GB.

A plain Studio opened on the same place, with no rbx-forge, had the same working set, so rbx-forge was not the cause. With the files of Studio moved out of the cache folder, the same Studio held 2.2 GB, and the driver started new files of 16 MB. The files were then deleted.

The cache grows again as Studio updates. If E4 shows a mapped file in `DXCache` with more than a few hundred MB, close Studio and delete the `.nvph` files of Studio, or set a lower Shader Cache Size in the NVIDIA Control Panel. The first launches after a delete compile the shaders again.

## Trial E5, saves

E5 checks that a save library can load, save and release a profile outside Studio. If it can, save code gets tests that need no Studio. The trial runs two libraries, each behind the same adapter:

- **ProfileStore.** [ProfileStore](https://github.com/MadStudioRoblox/ProfileStore) is a copy of the module at commit `9580f7c` of 25 March 2025, the last commit that changes it. The copy, its licence and the full commit id are in `games/nest-raid/src/server/saves/vendor/profile-store/`. The game uses this library. Until 10 December 2026 it came from the npm package `@rbxts/profile-store` 1.0.3.
- **DataForge.** [DataForge](https://pepeeltoro41.github.io/dataforge) comes from the npm package `@rbxts/dataforge` 0.4.1. Only the trial uses it.

```sh
cd trials
node e5.ts    # compiles the game, then three runs of each adapter and one more ProfileStore run, in ree
```

Each run is a new server run of ree with an empty store. The harness `games/nest-raid/test/run-e5.luau` works through the adapter. It loads the profile of a new player, writes a changed save, releases the profile, loads it again and reads the save back. ree emulates `DataStoreService` in memory, and both libraries write to it as they do on a Roblox server. One more run holds `MessagingService:SubscribeAsync` open and loads a profile through the ProfileStore adapter. The trial passes when both adapters do every step and that load returns.

### Result on 10 December 2026, with the npm package

E5 passed. The trial did not hold `SubscribeAsync` open on that day.

| Library | Runs that passed | Median | Second load of a held profile |
|---|---|---|---|
| ProfileStore, npm package 1.0.3 | 3 of 3 | 108 ms | Refused |
| DataForge 0.4.1 | 3 of 3 | 108 ms | Refused |

Each time runs from the start of ree to a checked report. The compile is not in it.

- **Both libraries run in ree with no change.** Each one wrote a record to the emulated `DataStoreService` and read it back after a release.
- **The trial proves less than a Roblox server does.** One ree process holds the store in memory. So the trial does not cover a profile that another server holds, a server that crashes, the limits of the real data stores, a Roblox service that answers slowly while a profile loads, or a save that outlives the server.
- **E5 calls the save adapters directly.** [Trial E6](#trial-e6-a-player-leaves-and-joins-again) makes a player leave and join again through the saves service. Jest specs cover the rules of a save on their own.
- **The npm package of ProfileStore held an old copy of the library.** A third party publishes the package, and its last release is from November 2024. Its copy lacks the three changes that ProfileStore made to its code since the first release of the package. Two are from 29 October 2024. The third is from 25 March 2025, and it stops a `MessagingService` call from blocking. The game left the package for that reason, and the next result is with the copy from the repository.
- **DataForge is three months old.** Its first npm release is from 2 September 2026.
- **Each adapter uses its own store name.** A later change of library needs a migration of the saves.

The saves service makes three choices:

- **A player gets a nest only after their save loads.** If the load fails, the service kicks the player with a message that asks them to join again. Nobody plays on an empty save that could replace the real one.
- **A save holds the coins and the kind of egg in each slot.** An egg in the hands of a player counts in the slot of the nest it belongs to, by the rule in the [README of the game](../games/nest-raid/README.md). The shape of a save is the same as before that rule, so an older save still loads.
- **In Studio, ProfileStore uses its mock store.** A playtest never touches a real data store.

### Result on 10 December 2026, with ProfileStore from its repository

E5 passed again after the game left the npm package.

| Library | Runs that passed | Median | Range | Second load of a held profile |
|---|---|---|---|---|
| ProfileStore, commit `9580f7c` | 3 of 3 | 132 ms | 127 to 134 ms | Refused |
| DataForge 0.4.1 | 3 of 3 | 130 ms | 124 to 133 ms | Refused |

Each time runs from the start of ree to a checked report. The compile is not in it. Other agent work ran on the laptop during the runs, so the times say nothing against the earlier result.

- **The copy is the file of the ProfileStore repository.** `ProfileStore.luau` and `LICENSE` are the files of commit `9580f7c`, byte for byte. `git rev-parse HEAD:games/nest-raid/src/server/saves/vendor/profile-store/ProfileStore.luau` prints the blob id that `gh api "repos/MadStudioRoblox/ProfileStore/contents/ProfileStore.luau?ref=9580f7c" --jq .sha` prints. The licence is Apache-2.0, which allows the copy when the licence text stays with it. The type declaration next to the module is new and covers what the adapter calls, and no more.
- **The trial now fails on the old copy.** One more run of ree, with the harness `games/nest-raid/test/run-e5-subscribe.luau`, holds `MessagingService:SubscribeAsync` open and loads a profile through the adapter. With the npm copy, the load did not return and `node e5.ts` failed. With the new copy, the adapter returned a profile with 50 coins while the call was still open. The change of 25 March 2025 does that.
- **A save of the old copy still loads.** The adapter keeps the store name `NestRaidPlayerSaves`. In one server run of ree, the new copy loaded a record that the npm copy had written. That run is not part of the trial.
- **Trial E6 passed on the new copy.** `SavesService` restored the four nests of that trial through the new copy, in three runs of three.
- **The trial proves no more about a Roblox server than before.** One held `SubscribeAsync` call in ree is not a slow Roblox service. A profile that another server holds, a server that crashes and the limits of the real data stores stay outside the trial. In Studio the adapter uses the mock store of the new copy. One ree run with `IsStudio` set to true loaded, saved and reloaded a profile through that mock store, and wrote no record to the data store. That run is not part of the trial, and no Studio playtest ran with the new copy.

## Trial E6, a player leaves and joins again

E6 checks that the game gives a player their nest back when they join again. It runs the real server of the game in ree, with `SavesService` and the ProfileStore adapter on the in-memory `DataStoreService` of ree.

```sh
cd trials
node e6.ts    # compiles the game, then three server runs in ree
```

Each run is a new server run of ree with an empty store. The harness `games/nest-raid/test/run-e6.luau` starts the compiled server, lets a player in with `Context.Join` and lets them go with `Context.Leave`. It plays the game from outside, as a scenario does. It sets the stock of a stall, moves a character, and raises the `Triggered` event of a prompt in the name of a player. It reads each result from the world of the server.

A run plays five cases, each with its own players:

| Case | What the player does | What the trial checks |
|---|---|---|
| Placed egg | Leaves with an egg in slot 1 and the coins that the egg paid | After the second join, the same coins and the egg in slot 1 |
| Egg in hand | Leaves with a second egg that they bought and did not place | After the second join, the coins after the purchase and the second egg in slot 2 |
| Raid | Leaves while a raider carries the egg of slot 1 away | After the second join, the egg in slot 1, and the raider holds no egg |
| Early removal | Leaves with a second egg in hand, after `CharacterRemoving` fired while they were still in `Players` | After the second join, the second egg in slot 2 |
| New character | Gets a new character with a bought egg in hand, and stays | The egg is gone, as after a death |

The trial passes when the five cases hold in every run.

### Result on 10 December 2026

E6 passed in three runs of three, in three calls of the script on this code, with ree 0.20.0. The nine runs took 180 to 381 ms, and the medians of the calls ran from 189 ms to 297 ms. Each time runs from the start of ree to a checked report, with the start of the server and the five cases in it. The compile is not in it. Other agent work ran on the laptop during the runs.

- **The trial found a bug in the game.** In ree, a leave removes the character of the player before `PlayerRemoving` fires. `CharacterService` took the removal of the character for a death, and a death destroys a bought egg in the hands of its owner. So the egg was gone before `SavesService` read the save. `CharacterService` now waits one frame after a character is removed, and applies the death rule only if the player is still in `Players`. With the code from before, the cases "Egg in hand" and "Early removal" fail in every run.
- **The fix does not read the player inside the event.** A first fix checked `player.Parent` inside the `CharacterRemoving` handler. That passes in ree, where the handler runs after the player has left `Players`. The [docs of ree](https://github.com/Anime-Vanguards/roblox-engine-emulator/blob/v0.20.0/docs/engine.md) give the order of the events under "Players leaving", as measured in play sessions of Studio 0.747 with deferred signals. They do not give the parent of the player inside a handler, and with immediate signals the player may still be in `Players` there. The case "Early removal" builds that order. The harness raises `CharacterRemoving` while the player is in `Players`, then destroys the player in the same frame. The first fix fails that case in every run. The harness made that order, and no Studio run showed it. The fix assumes that a leave is over by the next frame. Roblox documents no such guarantee, and no Studio run checked it.
- **A new character still counts as a death.** With no death at the removal of a character, the case "New character" fails in every run. That death now lands one frame after the removal. A player who gets a new character and leaves within that frame keeps the egg.
- **The trial fails when the save is wrong.** With the rules from before the save held an egg in the hands of a player, the cases "Egg in hand", "Raid" and "Early removal" fail in every run. With a write at the leave that drops the eggs, the four cases with a second join fail in every run.
- **The trial proves less than a Roblox server does.** One ree process holds the store in memory, so no save outlives the process. No client runs, so no player holds a prompt. No Roblox server ran. A check with `task.defer` in place of the wait of one frame also passes the five cases, so the trial does not tell those two apart.

## Trial E7, a raid between two clients

E7 checks that the game works when two players each have a client. It runs the compiled game in a loopback run of ree. A loopback run holds one server and two clients in one process. Each client has its own Luau VM, and what one side sends reaches the other side one frame later.

```sh
cd trials
node e7.ts    # compiles the game, then three loopback runs in ree
```

Each run is a new ree process. The harness `games/nest-raid/test/run-e7.luau` starts the server of the game and copies the client scripts of the game into each player. Each client then runs the Flamework start, the Tether messages, charm-sync and the Vide HUD of the game. Player 41 owns the nest that is raided, and player 93 is the raider.

A run plays one raid in nine steps:

| Step | What happens | Who acts |
|---|---|---|
| `joined` | Both players have a nest and 50 coins. | The game |
| `bought` | Player 41 buys an egg at a stall. | The harness raises `Triggered` of the Buy prompt on the server |
| `victim-deposited` | Player 41 places the egg in slot 1. | The harness moves the character on the server |
| `locked` | Player 41 locks their nest. | The client of player 41 presses its Lock button |
| `locked-steal-rejected` | Player 93 tries the egg, and it stays. | The harness raises `Triggered` of the Steal prompt on the server |
| `unlocked` | The lock ends after 20 s. | The game |
| `stolen` | Player 93 takes the egg. | The harness raises `Triggered` of the Steal prompt on the server |
| `raid-deposited` | Player 93 places the egg in their own nest. | The harness moves the character on the server |
| `sold` | Player 93 sells the egg. | The client of player 93 presses its Sell button |

At each step the server sends its world to both clients through a remote event of the harness. Each client waits until the world that charm-sync gave it equals that world, field by field. The trial passes when these four things hold in every run:

- Both clients reach the world of the server at the nine steps.
- The lock of player 41 changes the nest of player 41 only, and the sale pays 12.5 coins to player 93 only.
- Each client receives its own toast and no other. Player 41 reads that a raider stole the egg, and player 93 reads that the raid is complete.
- At the step `stolen`, the HUD of player 93 shows the carry badge, and the HUD of player 41 shows "Raid in progress" in slot 1.

### Result on 10 December 2026

E7 passed in three runs of three, in three calls of the script on this code, with ree 0.20.0. The nine runs took 376 to 482 ms, and the medians of the calls ran from 383 ms to 444 ms. Each time runs from the start of ree to a checked report, and the compile is not in it. ree runs on its own clock, so the 20 s of the lock pass in a fraction of a second. Other agent work ran on the laptop during the runs.

- **Tether tells two clients apart.** The Lock message of one client locked the nest of that player only. The Sell message of the other client paid that player only. With the server changed to send every toast to every player, the trial fails in every run.
- **charm-sync gives both clients the world of the server.** With the server changed to leave player 93 out of the sync, the trial fails in every run at the first step.
- **A client of ree cannot trigger a prompt on the server.** A first probe held the Steal prompt from the client of player 93. ree reported `ProximityPrompt.InputHoldBegin is not emulated`. A `Triggered` event raised on that client reached a listener on that client, and the server received none. So the harness raises `Triggered` on the server in the name of the player. The engine carries a prompt from a client to the server, and Tether has no part in that path. The `loop` scenario triggers the same prompts from a real client in Studio, with one player.
- **The trial proves less than two Roblox clients do.** One process holds the three sides, with a delay of one frame and no network. So no message is late, lost or out of order. The clients run without the default player scripts of Roblox, draw nothing and take no mouse or key input. The harness moves the characters on the server. No Roblox server and no Studio client ran.
- **A full check needs one of two things.** Either a test in Studio with two clients, or a ree that carries a prompt from a client to the server. This trial used neither.

## Ownership

- rbx-forge is the only program that starts and stops Studio. The trial never calls `manage_instance` of robloxstudio-mcp.
- The trial script starts the robloxstudio-mcp server and stops it when the run ends.
- The script gives the verdict from what it observes. No agent judges the result.

robloxstudio-mcp installs a Studio plugin that can run any Luau. The plugin loads in every place that Studio opens on the computer, and it acts only while its server runs.
