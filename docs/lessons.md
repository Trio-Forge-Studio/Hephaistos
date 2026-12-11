# Lessons from the first Hephaistos

The first Hephaistos was a Rust engine named `heph`, a game template, a test game named Nest Raid, and seven trials. It ran from 9 to 11 December 2026 on one Windows 11 laptop: a Ryzen 9 5900HS with 15.4 GB of memory. This page keeps what it proved. The code is gone from the tree, and it stays in the git history.

```sh
git show 1cb4bae:trials/README.md          # the full trial results
git show 1cb4bae:engine/README.md          # the engine, the verdict and the queue
git ls-tree -r --name-only 1cb4bae         # every file of the old tree
git archive 1cb4bae template/game | tar -x # recover the game template
```

## The Studio loop

[rbx-forge](https://github.com/christopher-buss/rbx-forge) 2.4.1 starts Studio with hidden windows and connects Rojo 7.7.1 to it. [robloxstudio-mcp](https://github.com/Chrrxs/robloxstudio-mcp) 3.6.0 then reads and controls that Studio. This worked in every run with no person at the keyboard.

| Measurement                                                         | Value        |
| ------------------------------------------------------------------- | ------------ |
| `forge up --studio`, from a closed Studio to a synced hidden Studio | 16 to 21 s   |
| A changed TypeScript file, from the write to the script in Studio   | 1.5 to 1.6 s |
| `forge down`, from the command to no process left                   | 2 s          |
| A screenshot from `CaptureService` in a hidden Studio               | about 1 s    |
| A Luau call through robloxstudio-mcp                                | 3 to 4 ms    |

- **The launch is not silent.** The splash screen shows for about 3 s and the main window for about 2 s, and the main window takes the keyboard focus. After that, no window shows.
- **A Studio update breaks the launch.** Studio updates itself when it starts. The process that rbx-forge launched then exits with `studio_launch_failed`, and the installer reopens a visible Studio with no Rojo server. No run met an update, so the code that handled it never ran.
- **rbx-forge is the only thing that starts and stops Studio.** Never call `manage_instance` of robloxstudio-mcp.
- **rbx-forge refuses to run under pnpm.** Run it as `bun x forge`.
- **`forge up` cannot leave a Windows job object.** Under `cargo run`, or any parent that puts its children in a job, the session never detaches. The new app has to start rbx-forge from a process that is not in a job, or the session dies with the app.
- **The robloxstudio-mcp plugin can run any Luau.** It loads in every place that Studio opens on the computer, and it acts only while its server runs.

## Memory

Trial E4 first measured 6 GB per Studio, and a second Studio ran out of memory while it started. Most of that figure was not Studio.

- **The 6 GB came from an 8 GB NVIDIA DirectX shader cache file that Studio mapped.** It looked like Studio using too much memory.
- **With that cache cleared, one Studio takes 2.1 to 2.9 GB of working set.** E4 was fixed to split the working set into private pages, images and mapped files, and to record the size of that cache.
- **The rbx-forge session adds its watch-mode compiler and Rojo.** The compiler alone peaked at 1 GB on a small game.

## The compiler

Standard roblox-ts 3.0.0 with Flamework 1.3.2, on the game and on copies of it.

| Measurement                                        | 14 files | 574 files |
| -------------------------------------------------- | -------- | --------- |
| Full build                                         | 2.95 s   | 14.58 s   |
| Build with nothing changed                         | 1.82 s   | 3.44 s    |
| Watch rebuild, edit of a file that nothing imports | 0.69 s   | 1.49 s    |
| Watch rebuild, edit of the most imported file      | 1.35 s   | 8.10 s    |
| An edit, then `forge status --wait`                | 2.31 s   | 8.72 s    |
| Peak memory of the watch-mode compiler             | 986 MB   | 2,418 MB  |

- **A build costs about 3 s plus 21 ms per file.** TypeScript itself takes 59 to 72 % of the time, and roblox-ts 4 to 10 %.
- **Work in the Windows temp folder is about three times slower.** Install, compile, lint and test all took longer there. Create games on a normal drive.

### What the libraries needed

- **Tether needs `@rbxts/destroyable` 1.0.9.** With 1.0.11, Tether fails at start with `attempt to index nil with 'constructor'`. Fix it with an override.
- **The Tether serializer rejects some types.** Flamework reports `Unknown type 'player:${number}'`. Declare the charm-sync payload as `unknown` and validate it on arrival.
- **Flamework needs a clean build after it is added.** Until the old `tsbuildinfo` is gone, it reports `Flamework cannot be built in a dirty environment`. `tsconfig.json` also lists `node_modules/@flamework` in `typeRoots`.
- **Janitor has a different version name on npm.** 1.18.3 is published as `1.18.3-ts.0`.
- **The npm package of ProfileStore is stale.** A third party publishes it, and it lacks the fix of 25 March 2025 that stops a `MessagingService` call from blocking a load. Copy `ProfileStore.luau` and its Apache-2.0 licence from the repository at a fixed commit (`9580f7c`).

## Tests without Studio: ree

[ree](https://github.com/Anime-Vanguards/roblox-engine-emulator) (roblox-engine-emulator) runs the game's own Luau with no Studio.

| Way to run the same 15 Jest specs     | Median  |
| ------------------------------------- | ------- |
| ree 0.20.0                            | 0.17 s  |
| jest-roblox 0.4.12 in a hidden Studio | 16.87 s |

- **ree carries almost all the testing.** Rules, saves, a player who leaves and joins again, and two clients raiding each other all ran in ree in 0.1 to 0.5 s per run.
- **ree exits with 0 when a test fails.** The exception is a harness that raises an error. The harness has to raise on a failed test, or on no test run at all.
- **Jest needs a set-up file for more than one spec file.** Each spec file gets a new roblox-ts runtime, which refuses a module that an earlier runtime registered in `_G`. The error is `Invalid module access! Do you have multiple TS runtimes trying to import this?`. `test/jest-setup.luau` clears those entries before each file.
- **A failed test points to a Luau line, not a TypeScript line.** Standard roblox-ts writes no source map.
- **A loopback run holds one server and two clients in one process.** Each client has its own VM, and a message arrives one frame later. Flamework, Tether, charm-sync and a Vide HUD all ran in it.
- **A client in ree cannot trigger a `ProximityPrompt` on the server.** `InputHoldBegin` is not emulated, so the harness raises `Triggered` on the server in the name of the player.
- **ree found a real bug.** In ree, a leave removes the character before `PlayerRemoving` fires, and the game took that for a death. The fix waits one frame and checks that the player is still in `Players`. Roblox documents no guarantee for that order, so do not trust one event order. Test both.
- **ree emulates `DataStoreService` in memory.** ProfileStore and DataForge both ran unchanged. One process proves nothing about another server that holds a profile, a crash, or the limits of the real data stores.

## The playtest verdict

`heph replay` played a scenario in a hidden Studio and gave one of three verdicts. This is the part that made Hephaistos more precise than an agent that judges its own test.

**PASS needs four facts, and the report holds the evidence of each.**

1. **The place holds the current build.** `forge status --wait` reports a finished build with no error. For each script that `rojo sourcemap` lists, the class and the SHA-256 of the file equal the class in Studio and the SHA-256 that Studio computes of the source. The engine compares them in the edit place before the playtest and in the server of the playtest. After the playtest, the build on disk is still the same.
2. **The consoles hold no script error.** The engine writes one random marker to the server console and one to the client console, then reads the log until both arrive. That proves the whole log was read.
3. **Every step finished.**
4. **Every expected result is true.**

**FAIL means the game is wrong.** An expected result is false, or a console holds an error.

**INCONCLUSIVE means the replay proved nothing.** Each one has a named reason: `scenario-invalid`, `queue-failed`, `foreign-studio`, `studio-updating`, `session-failed`, `build-has-errors`, `tools-not-connected`, `place-not-current-build`, `build-changed-during-replay`, `playtest-did-not-start`, `step-did-not-finish`, `studio-tool-failed`, `consoles-not-read`, `playtest-did-not-stop` or `studio-did-not-close`.

- **When several reasons apply, the INCONCLUSIVE reasons about the session win over FAIL.** A false result on a stale place says nothing about the current code.
- **A missing button is INCONCLUSIVE, and a button that does nothing is FAIL.** An action that cannot run did not observe the game.
- **An expression that raises an error is INCONCLUSIVE.** It is not FAIL.

| Replay                      | Time                                                   |
| --------------------------- | ------------------------------------------------------ |
| From a closed Studio        | 32 to 40 s, of which 19 to 21 s is the start of Studio |
| On a kept session, 3 steps  | 11 to 13 s                                             |
| On a kept session, 21 steps | 21 to 22 s                                             |
| Prove the build             | 3.2 to 3.7 s                                           |
| Start the playtest          | 3.2 to 3.6 s                                           |
| Stop the playtest           | 1.4 to 2.8 s, once 8.1 s with no known cause           |

These are the limits that the engine never closed:

- **The proof covers scripts only.** A model, a value or a property that Rojo syncs can differ, and it does not see that. It does not read the client scripts.
- **An error during the stop of the playtest is lost.** Studio drops the playtest log when the playtest stops. An error in `BindToClose` or `PlayerRemoving` is not seen.
- **The log has no peer label.** An error from the edit place or a plugin during the playtest counts as a script error.
- **`goto` teleports and `prompt` calls the prompt's API.** A replay does not prove that a player can walk there or hold the prompt. The prompt needed the camera aimed at it for 0.7 s, a value that worked and was never measured.
- **One player on the default device.** robloxstudio-mcp has a multi-client playtest and a device simulator that nobody tried.

## The scenario format

A scenario was a TOML file with a list of steps. This was the decision, and it still holds in TypeScript:

- **The engine owns the control flow.** It owns the polls, the timeouts, the order and the verdict. A scenario has no loop, no branch and no error handler. A script that can catch an error or retry forever can no longer say which result failed.
- **The file owns the knowledge of the game.** An expected result is a Luau expression that the engine evaluates in the server or the client. Only the game knows the shape of its store.
- **`wait_for` polls until true, and `expect` must be true in that same poll.** A wait alone can hide a wrong first value: a purchase that charges 30 and refunds 5 ends at 25.
- **No step sleeps for a fixed time.** A scenario waits for a state.
- **`arrange` is the only action that changes the game.** The report counts the `arrange` steps, so a reviewer sees how much of the game the scenario bypassed.
- **The engine rejects any setting it does not support.** A verdict on settings other than the stated ones is false evidence.
- **The scenario lives outside the game's source.** A place that holds test code is not the place that ships.
- **Rejected options:** natural language that an agent interprets, recorded coordinates, YAML, JSON, and Luau runners inside the playtest. A runner inside the game dies with the game and gives no report.

## The playtest queue

Several agents can ask for a playtest at once, and the old engine allowed one Studio per machine. `heph` held one slot per machine, with an exclusive OS file lock that the OS releases when the holder dies. Requests ran in order of arrival.

- **A slot is not enough on its own.** A replay also refuses to start a Studio while another Studio runs, and ends with `foreign-studio`.
- **A killed launcher leaves a Studio that is still starting.** rbx-forge runs on after its parent dies, so the engine recorded each launch and made other games wait up to 120 s for it.
- **A kept session holds Studio with no holder of the slot.** Another game then gets `foreign-studio` until someone runs `forge down`.

### Parallel Studios

Pull request #25 ran replays of different games in parallel Studios. It was closed unmerged when the project restarted, and its code is at commit `47505de` on the branch `feat/engine-parallel-studios`. Its findings:

- **Two Studios ran together on the 15 GB laptop.** Two replays took 54 to 57 s together, against about 70 s one after the other, and passed 3 times in a row.
- **A slot opened only when memory allowed.** The rule was 3.5 GB per Studio plus a 1.5 GB reserve, at most 4 Studios. A Studio younger than 90 s counted twice, because it was still growing.
- **The robloxstudio-mcp plugins all connect to one port.** When the server that owned the port stopped, the calls of every other server failed for 3.5 s. A detached bridge process had to own the port while any replay ran.
- **Finding which Studio is yours takes work.** Launches ran one at a time. Each replay took the one untagged Studio that registered during its launch, and put a non-archivable `HEPH_SESSION` object holding its rbx-forge session id into the place. A kept session found its Studio again by that tag.
- **Screenshots fail sometimes next to another Studio.** In 1 replay of 8 run beside another Studio, robloxstudio-mcp could not load the image of a screenshot (`Failed to load texture rbxtemp://239`). It never happened with one Studio alone.
- **One folder written two ways counted as two games.** A plain path and a `\\?\` path have to be normalised before they are compared.

The new app drops the one-Studio limit and gives each thread its own Studio, because the queue slowed production. The other lessons above still apply to each Studio it starts: a killed launcher, a kept session, and a Studio that another program started.

## The game template

| Job        | Library                          |
| ---------- | -------------------------------- |
| Framework  | Flamework                        |
| Networking | Tether                           |
| State      | Charm, with charm-sync           |
| UI         | Vide, with vide-charm            |
| Motion     | Ripple, with vide-ripple         |
| Cleanup    | Janitor                          |
| Logs       | rbx-log, one JSON line per event |
| Saves      | ProfileStore behind an adapter   |

- **The rules of the game are pure modules.** A rule takes a state and a command and returns the next state. It touches no Instance and no clock, so ree tests it in milliseconds.
- **One Flamework service owns each piece of state as a Charm atom.** Clients read it through charm-sync.
- **Every text a player sees goes through `text()`.** A lint rule rejects a text written directly in a `Text` property.
- **Only spec files import Jest.** A lint rule rejects the import elsewhere, because the place holds no spec.
- **roblox-ts already rejects imports across server, shared and client.** No lint rule is needed for that.
- **Only the save adapters call a save library.** A player gets their state only after the save loads. A failed load kicks the player, so nobody plays on an empty save that could overwrite the real one. In Studio, ProfileStore uses its mock store.
- **oxlint 1.97.0 runs the lint in 0.3 s.** Most of that is process start and the JS plugin. Its plugin interface is alpha, so pin the version.
- **A new game checks in 3 to 6 s on drive D.** That covers create, install, compile, lint and test.
- **Make each check verify more than an exit code.** For example, the number of files read, the suite names, and the tool versions. A wrong `ree` on the path, a file excluded by `tsconfig.json` and a folder ignored by lint all passed an exit code.

## Licences

- **ree, rur and ror are GPL.** The LICENSE files are GPL-2.0. The READMEs say the source is GPL-2.0-or-later and the binaries GPL-3.0-or-later. The old repository started their binaries and held none of their code. Keep it that way.
- **ProfileStore is Apache-2.0.** The licence text stays next to the copy.

## Privacy

- **Studio screenshots show the real Roblox account name.** Never commit them, and crop the account name out of anything shared.
- **The repository is public.** It holds no secret, token or personal data.
