# Agent instructions

Hephaistos is a personal app that lets coding agents build Roblox games and check their own work. This repository holds the test game, the trials that measure the tools around it, and the engine.

## Layout

```text
.github/
  actions/setup/    Installs Bun, Node, rokit and the rokit tools at fixed versions
  workflows/ci.yml  Runs the checks that need no Studio on every pull request
games/              One folder per game, each a standalone roblox-ts project
  nest-raid/        Nest Raid, the test game
    src/shared/     Code for the server and the client
    src/server/     Server code
    src/client/     Client code
template/           The game template and the scripts around it
  game/             The files of a new game
  create.ts         Creates a new game from the template
  check.ts          Checks a new game and times each step
  rules.ts          Proves that lint and the compiler reject bad code
  fixtures/         The bad files that rules.ts uses
  lint-cost.ts      Measures the cost of a lint run
  results/          Output of lint-cost.ts, ignored by git
  lib/              Helpers for the scripts
trials/             Scripts that run the game in a hidden Roblox Studio
  play.ts           Plays one scenario in a playtest and gives a verdict
  e1.ts to e7.ts    One script per trial
  scenarios/        One file per scenario
  lib/              Helpers for rbx-forge, Studio and the screen, and the path of the game
  results/          Output of the trials, ignored by git
engine/             The engine, a Rust command named heph
  src/              The code of heph
  src/bin/accept.rs The live acceptance checks of heph
  scenarios/        The scenarios of Nest Raid, one TOML file each
  acceptance/       Small scenarios with a known outcome, for the acceptance checks
  docs/             The reference of the scenario format and its decision record
  results/          Output of the acceptance checks, ignored by git
```

## Commands

Run these in `games/nest-raid/`:

- `bun install` installs the dependencies.
- `bun x forge compile --json` compiles the game once and prints the errors of roblox-ts.
- `bun x forge down --json` stops the session that a trial left running.
- `ree run --harness test/run-jest.luau --rojo test.project.json --mode edit --run-context edit --load-module --seconds 60` runs the compiled Jest specs with Studio closed. Run `rokit install` first to install the pinned ree binary.

Run these in `template/`:

- `node create.ts <folder>` creates a new game in an empty folder, then installs its dependencies and its tools.
- `node check.ts` creates a new game in a temp folder, then installs, compiles, lints and tests it. It prints the time of each step and needs no Studio.
- `node check.ts <folder>` compiles, lints and tests a game that exists.
- `node rules.ts` creates a new game, adds each file of `fixtures/` to it, and checks that lint or the compiler rejects it.
- `node lint-cost.ts` measures a lint run on a new game and on the source of Nest Raid. It reads `games/nest-raid/src` and never writes to it.
- `bun x tsc --noEmit -p .` type-checks the template scripts. Run `bun install` first.

Run these in `trials/`:

- `bun x tsc --noEmit -p .` type-checks the trial scripts.
- `node play.ts <scenario>` plays `scenarios/<scenario>.ts` in a hidden Studio. It exits with 0 when every step passed and the game logged no error.
- `node play.ts <scenario> --keep` leaves the session running. A play of `loop` then takes 15 to 19 s, and a first play takes about 35 s.
- `node e2.ts` measures the build of the game. It needs Studio closed and no rbx-forge session.
- `node e3.ts` compiles the game, then measures the same Jest specs in ree and hidden Studio. Close Studio and stop rbx-forge before running it.
- `node e4.ts` measures the memory of Studio. Close Studio and stop rbx-forge before running it.
- `node e5.ts` compiles the game, then loads, saves and reloads a profile through each save adapter in ree. It needs no Studio.

Run these in `engine/`:

- `bun install` installs the fixed version of robloxstudio-mcp that `heph` starts.
- `cargo build --locked --bins` builds `target/debug/heph` and `target/debug/accept`.
- `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings` and `cargo test --locked` are the bar for a change. They need no Studio.
- `./target/debug/heph check <FILE>...` validates scenario files. It exits with 0 when every file is valid and with 2 otherwise.
- `./target/debug/heph replay scenarios/<name>.toml --game ../games/nest-raid` replays one scenario in a hidden Studio. It exits with 0 for PASS, 1 for FAIL and 2 for INCONCLUSIVE. With `--keep` it leaves the session running, and `--json` prints the report.
- `./target/debug/accept pass` replays `boot` and `loop` from a closed Studio and on a kept session. `./target/debug/accept faults` checks the FAIL and INCONCLUSIVE verdicts. `./target/debug/accept queue` starts two replays of one game together and checks that they run one after the other. `./target/debug/accept parallel --second <DIR>` starts replays of this game and of the game in `<DIR>`, another worktree, and checks that they run side by side. All of them need Studio closed and no rbx-forge session.
- `./target/debug/heph mcp` serves the tool `scenario` over MCP on stdin and stdout. `./target/debug/accept mcp` calls that tool on a closed Studio and on a kept session, and needs Studio closed like the other checks.
- `./target/debug/heph queue status` shows who holds the Studio slots of the machine and who waits. `./target/debug/heph queue run -- <COMMAND>` runs a command while it holds the machine alone.

## Rules

- Prove a gameplay change with a scenario that passes. A build that compiles proves nothing about the game.
- Never start Studio yourself. `play.ts` and `heph replay` start and stop it through rbx-forge. E3 uses the Jest CLI to start and stop its own hidden Studio.
- `heph replay` runs replays of different games side by side, as many as memory allows: two on this laptop. One Studio takes about 2.6 GB of the 15 GB of memory when open and 3.4 GB in a playtest, as trial E4 measured. Replays of the same game folder run one after the other. Another worktree is another game folder.
- `heph replay` waits for a Studio slot by itself. A tool that starts Studio without `heph`, such as `node play.ts` or a trial, does not, and it takes the first Studio that it sees. Run it as `../engine/target/debug/heph queue run -- node play.ts <scenario>` when another agent may replay at the same time. It then waits until no replay runs, and holds the machine alone.
- Stop the session with `bun x forge down --json` when you finish. A kept session holds no slot but keeps its memory, so it leaves less room for the replays of other games.
- Run rbx-forge as `bun x forge`. It refuses to run under pnpm.
- Scenarios drive the running game from outside. Put no scenario code or test hooks in `games/nest-raid/src/`. Jest specs can live beside the modules they test. The default Rojo project excludes them, and `test.project.json` mounts them for the Jest runners.
- A change in `template/game/` reaches every new game. Run `node check.ts` in `template/` after such a change, and `node rules.ts` after a change of a lint rule.
- Game code never calls a save library. Only the adapters in `games/nest-raid/src/server/saves/` do, and only `games/nest-raid/src/server/saves-service.ts` uses an adapter.
- Fix the version of every dependency. `bunfig.toml` sets `exact = true`.
- `trials/results/` and `games/nest-raid/.heph/` hold screenshots that show a real Roblox account. Never commit them, and never copy their files to another folder of the repository.
- Run `heph` and `accept` as built executables. Under `cargo run`, `forge up` cannot detach, and a replay that has to start Studio ends INCONCLUSIVE.
- This repository is public. Never commit a secret, a token or personal data.
- Add no co-author line and no "generated with" line to a commit.
