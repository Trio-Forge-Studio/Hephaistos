# The engine

The engine is a Rust command named `heph`. It has no UI. An agent calls it to replay a scenario of a game and to get a verdict. Run every command below from the root of the repository.

```sh
cd engine
cargo build --locked --bins
./target/debug/heph check scenarios/boot.toml scenarios/loop.toml
```

`heph check` reads scenario files and names every mistake in them in one pass. It needs no Studio. It exits with 0 when every file is valid, and with 2 otherwise. With `--json` it prints one JSON report.

## Scenarios

A scenario is a TOML file with a list of steps. A step does at most one action, then waits for expected results that the engine reads from the running game. The engine owns the control flow, which is the polls, the timeouts and the verdict. The file owns what only the game knows, which is the Luau expressions that read its state.

| Document | Content |
|---|---|
| [`docs/scenario-format.md`](docs/scenario-format.md) | The reference of the format, with every key, every action and the rule that gives the verdict. |
| [`docs/scenario-format-decision.md`](docs/scenario-format-decision.md) | What the format had to do, what was chosen, and the nine options that were rejected. |

`engine/scenarios/` holds the scenarios `boot` and `loop` of Nest Raid in this format. They state the checks of the two files in `trials/scenarios/`, and they give a click the same 1 s to change the state of the server. They stay in `engine/` until `heph` replaces `trials/play.ts`, and then move into the game project.

## Replay

```sh
cd engine
bun install    # once, installs the fixed version of robloxstudio-mcp
./target/debug/heph replay scenarios/loop.toml --game ../games/nest-raid          # starts a hidden Studio, replays, stops Studio
./target/debug/heph replay scenarios/loop.toml --game ../games/nest-raid --keep   # leaves the session open for the next replay
```

`heph replay` plays one scenario in a playtest of a hidden Studio and gives a verdict. It exits with 0 for PASS, with 1 for FAIL and with 2 for INCONCLUSIVE. It prints one line per step, then the verdict, its reasons and the time of each stage. With `--json` it prints the full report. The report and the screenshots go to `<game>/.heph/replays/<time>-<scenario>/`, which git ignores. A bare name such as `loop` resolves to `<game>/scenarios/loop.toml`.

The engine starts Studio through rbx-forge and drives it through robloxstudio-mcp, as `trials/play.ts` does. It closes a session only when it started that session in the same replay and `--keep` is absent. When a session of the game runs with its compiler and no Studio, the replay adds Studio to it and closes only Studio at the end. `bun x forge down --json` in `games/nest-raid/` ends a kept session.

Run the built executable. `cargo run` puts its child processes in a job that `forge up` cannot leave. A replay that has to start Studio then ends INCONCLUSIVE with the reason `session-failed`.

### The verdict

PASS needs these four facts. The report holds the evidence of each.

| Fact | How the engine proves it |
|---|---|
| The place holds the current build. | `forge status --wait` reports a finished build with no error. `rojo sourcemap` lists the scripts of the build, which are 159 for Nest Raid. The class and the SHA-256 of each file equal the class of the same script in Studio and the SHA-256 that Studio computes of its source. The engine compares them in the edit place before the playtest, and in the server of the playtest. After the playtest, the build on disk is still the same build with the same files. |
| The consoles hold no script error. | The engine writes one random marker in the server console and one in the client console, then reads the log until both markers arrive. An entry of level error since the start of the playtest is a script error. The report says which markers arrived, how many entries the engine read and how many Studio dropped. |
| Every step finished. | Each action ran, and no observation gave an error at its deadline. |
| Every expected result is true. | Each entry of `wait_for` became true before its timeout, and each entry of `expect` was true in that same poll. |

FAIL means that the game is wrong. An expected result is false, or a console holds a script error. INCONCLUSIVE means that the replay proved nothing about the game. Each verdict other than PASS comes with reasons from this table.

| Reason | Verdict | Meaning |
|---|---|---|
| `scenario-invalid` | INCONCLUSIVE | The file does not pass `heph check`. |
| `queue-failed` | INCONCLUSIVE | The engine could not read or write the files of the playtest queue. |
| `foreign-studio` | INCONCLUSIVE | A Studio runs that the rbx-forge session of this game did not start. The engine starts nothing and closes nothing. |
| `studio-updating` | INCONCLUSIVE | The Roblox installer runs. The engine does not wait for it. |
| `session-failed` | INCONCLUSIVE | rbx-forge could not open the session or report its state. |
| `build-has-errors` | INCONCLUSIVE | The last build has errors, or no build is finished. |
| `tools-not-connected` | INCONCLUSIVE | robloxstudio-mcp did not find exactly one Studio. |
| `place-not-current-build` | INCONCLUSIVE | A script in Studio differs from the build on disk. The reason names up to three such scripts. |
| `build-changed-during-replay` | INCONCLUSIVE | A new build started, or a built file changed, before the replay ended. |
| `playtest-did-not-start` | INCONCLUSIVE | Studio did not start the playtest. |
| `expectation-false` | FAIL | An expected result is false. |
| `script-error` | FAIL | A console holds an error. |
| `step-did-not-finish` | INCONCLUSIVE | An action could not run, or an observation gave an error at its deadline. |
| `studio-tool-failed` | INCONCLUSIVE | A call to robloxstudio-mcp failed. |
| `consoles-not-read` | INCONCLUSIVE | A marker did not arrive within 5 s, or Studio dropped log entries. |
| `playtest-did-not-stop` | INCONCLUSIVE | Studio did not stop the playtest. |
| `studio-did-not-close` | INCONCLUSIVE | Studio still runs 30 s after rbx-forge was asked to close it. |

When several reasons apply, a reason from `scenario-invalid` to `playtest-did-not-start` wins, and a FAIL reason comes next. A false result on a place that is not the current build therefore gives INCONCLUSIVE, because it says nothing about the current code.

### The acceptance checks

```sh
cd engine
./target/debug/accept pass --runs 3   # boot and loop, from a closed Studio and on a kept session
./target/debug/accept faults          # a session with no Studio, seven small scenarios with a known outcome, then a stale place
```

Both commands need Studio closed and no rbx-forge session. Run one acceptance check at a time. A check takes the playtest slot before it closes Studio or edits the place, so it never cuts a replay of another process, but it expects to find the session as it left it. Each prints one row per replay, writes its result to `engine/results/`, which git ignores, and closes Studio at the end. Each exits with 0 when every replay gave the expected verdict.

### Result on 10 December 2026

The checks ran on the laptop of the trials, with rbx-forge 2.4.1, Rojo 7.7.1, robloxstudio-mcp 3.6.0 and Rust 1.99.1.

`accept pass --runs 3` gave PASS in 12 replays out of 12. `heph` measures each time from its start to the end of its last stage.

| Replay | Median of 3 | Range |
|---|---|---|
| `boot` from a closed Studio, with Studio closed at the end | 33.2 s | 32.0 to 39.0 s |
| `loop` from a closed Studio, with the session kept | 40.3 s | 40.2 to 40.4 s |
| `boot` on a kept session | 12.2 s | 11.3 to 13.3 s |
| `loop` on a kept session | 21.7 s | 21.4 to 21.9 s |

The same 12 replays give the time of each stage.

| Stage | Time | Replays |
|---|---|---|
| Open a hidden Studio and connect to it | 19.4 to 20.9 s | 6 |
| Connect to a kept session | 1.5 to 1.7 s | 6 |
| Prove the build | 3.2 to 3.7 s | 12 |
| Start the playtest | 3.2 to 3.6 s | 12 |
| Play the 3 steps of `boot` | 1.3 to 1.6 s | 6 |
| Play the 21 steps of `loop` | 10.3 to 11.4 s | 6 |
| Read both consoles | 0.13 s | 12 |
| Stop the playtest | 1.4 to 2.8 s | 11 |
| Stop the playtest, the slow case | 8.1 s | 1 |
| Close Studio | 2.3 to 2.7 s | 3 |

The start of Studio limits a replay from a closed Studio. On a kept session, the stages around the steps take 10 to 12 s, whatever the scenario. One stop of the playtest took 8.1 s, which gave the `boot` of 39.0 s. A stop of 8.1 s appeared once in each of two other runs that day, and nothing explains it yet.

In `loop`, the two steps that click a button took 0.30 to 0.37 s in the 6 replays. Their limit is 1 s.

Two cycles of three runs earlier the same day, before the last fixes, gave 32.6 to 40.2 s and 40.8 to 45.5 s from a closed Studio, and 11.2 to 13.1 s and 20.8 to 25.2 s on a kept session.

On a kept session, `heph` is slower than `trials/play.ts`, which took 15 s and 19 s for `loop` and 8 to 10 s for `boot`. `play.ts` does not prove the build, and that stage takes 3.2 to 3.7 s. The `prompt` action also waits 0.7 s, twice in `loop`. No measurement splits the rest of the difference.

`accept faults` gave the expected verdict in 10 replays out of 10.

| Replay | Verdict | Reason |
|---|---|---|
| `boot` on a session that ran with its compiler and no Studio | PASS | |
| An `expect` that is false | FAIL | `expectation-false` |
| A `wait_for` that stays false until its timeout | FAIL | `expectation-false` |
| An error raised in the server | FAIL | `script-error` |
| An error raised in the client | FAIL | `script-error` |
| A click on a button that does not exist | INCONCLUSIVE | `step-did-not-finish`, which names the button |
| An expression that raises an error | INCONCLUSIVE | `step-did-not-finish` |
| A press of Space, after which the character jumps | PASS | |
| `boot` after one script was changed in the place of Studio | INCONCLUSIVE | `place-not-current-build`, which names `ReplicatedStorage.TS.rules` |
| `boot` after the script was restored | PASS | |

After the first replay, Studio was closed and the session still ran with its compiler. The replay closed Studio in 2.3 s.

A place that does not hold the current build gives INCONCLUSIVE and not FAIL. A FAIL says that the game is wrong, and a replay on a stale place says nothing about the game.

The checks found these limits:

- **The proof of the build covers scripts only.** It compares the path, the class and the source of each script. A model, a value or a property that Rojo syncs can differ from the build, and the engine does not see it. In the server of the playtest, the engine ignores a script that the build does not have, because Roblox adds its own scripts there. It does not read the scripts of the client.
- **An error during the stop of the playtest is not read.** Studio drops the log of the playtest when the playtest stops, so the engine reads the consoles just before. An error that a script raises during the stop, for example in `BindToClose` or in `PlayerRemoving`, is not in the report, and the replay can still give PASS.
- **The log has no peer label.** robloxstudio-mcp gives one log for the edit place and the playtest. An error from the edit place or from a plugin during the playtest counts as a script error.
- **The engine does not wait for a Studio update.** It reports `studio-updating` when the Roblox installer runs. No replay met an update, so this path has never run.
- **The launch still takes the keyboard focus.** The engine starts Studio as trial E1 does, and E1 found this.
- **A replay does not prove that a player can get there.** `goto` teleports the character, and `prompt` calls the API of the prompt after it aimed the camera at it for 0.7 s. That wait is a value that worked, not a measured minimum.
- **One player on the default device.** The engine rejects a scenario that asks for more.
- **The numbers come from one laptop.** Each timing has 3 runs, and each fault ran once in this run.
- **No test makes the engine panic during a replay.** The engine catches a panic of a replay, reports `session-failed` and still closes the Studio that it opened. One test covers the report of the panic, and none covers the close.

## The playtest queue

This laptop holds one Studio in memory, and several agents can ask for a replay at the same time. `heph replay` therefore takes the playtest slot of the machine before it looks for Studio. It releases the slot when Studio is closed or kept. Requests that arrive together run one after the other, in the order of arrival.

```sh
cd trials
../engine/target/debug/heph queue status                       # who holds the slot, and who waits
../engine/target/debug/heph queue run -- node play.ts loop     # runs any command while it holds the slot
```

A replay that waits prints who holds the slot. Its report gives the wait as `queue_ms`, and the two moments between which it held the slot.

The slot is a file that the holder keeps locked with an exclusive lock of the operating system. The operating system releases the lock when the process ends, so a crash never leaves the slot taken. Each request also publishes a ticket, named by its time of arrival, and a request takes the slot only when no older ticket is alive. The files are in `%LOCALAPPDATA%\heph\queue`, or under `HEPH_HOME` when it is set.

Two rules together keep one Studio at most. The slot lets one replay run at a time. A replay also starts no Studio while another Studio runs, and ends with the reason `foreign-studio` when that Studio is not the session of its own game.

A third rule covers a `heph` that is killed while rbx-forge starts Studio for it. rbx-forge runs on and still opens that Studio, and the slot is free before the Studio process exists. A replay therefore records the launch in the queue folder before it asks for Studio, and removes the record when rbx-forge answers. A record that stays delays the next request of another game until the record is 120 s old. A cold start of Studio took 20 to 23 s in the acceptance checks.

`heph queue run` exists for a tool that starts Studio without `heph`, such as `trials/play.ts` and the trials E1, E3 and E4. Such a tool does not take the slot by itself.

```sh
cd engine
./target/debug/accept queue   # boot and loop started together, from a closed Studio
```

`accept queue` starts two replays at the same moment and reads the list of Studio processes until both end, with a pause of 0.25 s between two readings. It expects PASS twice, two Studio processes one after the other, never two in one reading, and two slot intervals that do not overlap.

### Result on 10 December 2026

`accept queue` passed, from a closed Studio.

| Measurement | Value |
|---|---|
| Verdict of the two replays | PASS and PASS |
| Wait of the first replay for the slot | 3 ms |
| Wait of the second replay for the slot | 32.7 s |
| From the release of the slot by the first replay to its take by the second | 34 ms |
| Readings of the list of Studio processes | 223 in 80 s, at most 0.7 s apart |
| Readings that show one Studio | 191 |
| Readings that show two Studios | 0 |
| Different Studio processes seen | 2, one per replay |

The check also passed in its three earlier runs that day, with a wait of 43.2 s, of 32.7 s and of 33.3 s for the second replay. In the 12 replays of `accept pass`, where the slot is free, a replay waits 3 to 6 ms for it.

The queue itself has 12 tests that use no Studio. 9 of them use ordinary processes. They cover two and eight requests that start together, four requests in order of arrival, a holder that is killed and a waiting request that is killed. The 3 others cover the record of a launch, with a limit of 0.6 s in place of 120 s. A request of another game waits for a record that stayed, a request of the same game does not, and a launch that ended leaves no record. The 12 tests passed in three runs of `cargo test` out of three. No test kills a `heph` during a real start of Studio.

`../engine/target/debug/heph queue run -- node play.ts boot` passed in its two runs, so `trials/play.ts` still works next to the engine.

The queue has these limits:

- **The slot covers a replay, not a kept session.** After `--keep`, Studio stays open with no holder. A replay of the same game reuses it. A replay of another game ends with `foreign-studio` until `bun x forge down --json` closes the session. The engine never closes a session that it did not start.
- **A tool that does not ask is not held back.** `trials/play.ts` and the trials start Studio whether the slot is free or not. Run them through `heph queue run` when another agent may replay.
- **A killed `heph queue run` frees the slot too early.** The command that it started runs on, without the slot.
- **A killed launch is covered for 120 s.** rbx-forge gives a first build up to 300 s, and a Studio that appears later than 120 s after its `heph` was killed can meet the Studio of another game. The request that waits for a killed launch waits the full 120 s, even when that Studio appears sooner, and then ends with `foreign-studio`.
- **One queue per value of `HEPH_HOME`.** Two processes with different values do not see the slot of each other. Only the `foreign-studio` rule then separates them, and it does not see a Studio that is still starting.
- **Two requests in the same instant can swap places.** They never hold the slot together.
- **The live check uses two requests.** The tests with eight requests use processes that only write a file.

## The MCP server

```sh
cd engine
./target/debug/heph mcp    # an MCP server on stdin and stdout
```

`heph mcp` gives an agent the replay as a tool. The plan names five tools for this server, and `scenario` is the first one. An agent host starts the server with the command `engine/target/debug/heph.exe` and the argument `mcp`.

| Argument of `scenario` | Meaning |
|---|---|
| `scenario` | A path to a scenario file, or a bare name for `<game>/scenarios/<name>.toml`. |
| `game` | The folder of the game project. A relative path starts at the working directory of the server. |
| `keep` | Leaves the Studio session open for the next replay. The default is `false`. |

The reply holds the report in two forms. `structuredContent` is the content of `report.json`. The text block is what `heph replay` prints, with the verdict, the reasons, the times and the path of the report. `isError` is false for the three verdicts, because a verdict is a result. A screenshot stays a path in the report, and the server sends no image.

During a replay, the server sends one progress notification per step when the call carries a progress token, and it still answers `ping`. Two calls at once run one after the other through the playtest queue. The server ignores a request to cancel, because a replay that stops halfway leaves Studio in an unknown state. When the host closes the connection during a replay, the server finishes the replay, then closes the session if a call of this connection kept it.

```sh
cd engine
./target/debug/accept mcp   # boot from a closed Studio, then loop on the kept session, both through the tool
```

### Result on 10 December 2026

`accept mcp` passed. It starts `heph mcp` as a child process and speaks MCP to it.

| Call of `scenario` | Verdict | Time | What the check also saw |
|---|---|---|---|
| `boot` from a closed Studio, with `keep` | PASS | 31.1 s | 3 progress notifications, one per step. A `ping` got its answer before the verdict. |
| `loop` on the kept session | PASS | 20.4 s | The report says that this call started no session. |

In both calls, `structuredContent` equals the `report.json` on disk. The server then ended with exit code 0 when the check closed its input. The check passed in its three earlier runs that day as well.

4 tests cover the protocol without Studio. They cover the list of tools, an INCONCLUSIVE reply for a scenario file that does not exist, a closed input with calls that still run, and the protocol errors, which are an unknown tool, invalid arguments, an unknown method and a line that is not JSON.

The server has these limits:

- **No agent host has started the server.** The check starts it as a child of `accept`, and `forge up` could detach from there. A host that keeps its servers in a job that `forge up` cannot leave would get INCONCLUSIVE with `session-failed` for a replay that has to start Studio.
- **The live check covers PASS only.** A reply with INCONCLUSIVE has one test without Studio. No test covers a FAIL reply.
- **Two calls at once, and a host that disconnects during a replay, never ran on Studio.** No test closes a kept session after a disconnect.
- **One tool of five exists.** Render, diff, gate and selection are not built.
