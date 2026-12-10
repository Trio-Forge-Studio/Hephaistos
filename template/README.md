# The game template

`template/game/` holds the files of a new game. A new game is a copy of that folder. It uses the libraries of [Nest Raid](../game/README.md) at the same versions, without the two save libraries. It adds [rbx-log](https://github.com/roblox-aurora/rbx-log) 0.6.3 for logs.

```sh
cd template
node create.ts ../../my-game    # copies the template, then installs the dependencies and the tools
node check.ts                   # creates a game in a temp folder, checks it and removes it
node check.ts ../../my-game     # checks a game that exists
```

`create.ts` refuses a folder that is not empty. The game takes the name of its folder, or the value of `--name`. The name holds only lowercase letters, digits and hyphens. With `--no-install`, the script copies the files and stops.

`check.ts` runs the steps below in order and prints the time of each one. It exits with 0 only when every step passed. A step is `skipped` when a step that it needs failed. With a game that exists, `check.ts` starts at `compile`. `--dir` names the folder of the new game, `--keep` leaves that folder in place, and `--json` prints one JSON object.

| Step | Command | The step passes when |
|---|---|---|
| `create` | | `template/game/` is copied to an empty folder. |
| `install` | `bun install --frozen-lockfile` | rbx-forge is in `node_modules`. |
| `tools` | `rokit install` | Each tool of `rokit.toml` prints the version that the file fixes. |
| `compile` | `bun run compile` | rbx-forge reports 0 errors, and `out/` holds at least as many Luau files as `src/` holds source files. |
| `test` | `bun run test` | The Jest report holds one suite with the name of each spec file of `src/`, at least one test, and no failed test. |

## What a new game holds

The starter game is a counter. One button adds one to a number that every player sees. The counter shows one pattern for each library, and a real game replaces it.

- **One pure module holds the rules.** `src/shared/state.ts` takes a state and a command and returns the next state.
- **One Flamework service owns the state.** It keeps the state in a Charm atom, and charm-sync sends it to each client through a Tether message. One Janitor for each player stops the sync when the player leaves.
- **A Vide HUD shows the state.** It reads the atom through vide-charm and moves the number with a Ripple spring.
- **Every text that a player sees goes through one function.** `text()` of `src/shared/text.ts` reads a table of texts, and a wrong key is a compile error.
- **Each log event prints as one JSON line.** `startLog` of `src/shared/log.ts` gives rbx-log one output. It prints `@log` and the event as JSON.
- **Specs sit next to the code, in any of the three folders.** `test.project.json` mounts the server, shared and client folders for Jest. The Rojo project of the game leaves the specs out.
- **The scripts of `package.json` are the commands.** `check.ts` runs `bun run compile` and `bun run test`, as an agent does.

`template/game/AGENTS.md` gives the rules of a new game to the agents that work in it.

## Result on 10 December 2026

A new game compiles with no error and passes its 5 tests in 3 spec files. Each time below is the range of three runs on the laptop of the trials, with Studio closed.

| Step | New game on drive D | New game in the Windows temp folder | Later check of the same game on drive D |
|---|---|---|---|
| `create` | 0.02 s | 0.03 to 0.04 s | |
| `install` | 0.5 s | 2.5 to 3.1 s | |
| `tools` | 0.3 s | 0.3 to 0.4 s | |
| `compile` | 3.4 to 3.9 s | 7.8 to 10.8 s | 2.7 s |
| `test` | 0.3 to 0.6 s | 1.5 to 1.9 s | 0.3 s |
| Total | 4.8 to 5.7 s | 12.8 to 16.6 s | 3.0 s |

- **No play in Studio checked the template.** The run that built the template had no Studio. The compile and the tests prove the build and the pure modules. Nothing proves yet that the HUD shows, that the button works, or that two clients stay in sync.
- **The Windows temp folder is about three times slower.** `check.ts` creates its game there by default. `install`, `compile` and `test` all take longer there. The run did not look for the cause. `--dir` chooses another folder.
- **`install` ran with a warm cache.** Bun already held every package. A first install on another computer downloads them.
- **Without `test/jest-setup.luau`, only the first spec file passes.** Jest gives each spec file a new roblox-ts runtime. A runtime refuses a module that an earlier runtime registered in `_G`, with `Invalid module access! Do you have multiple TS runtimes trying to import this?`. Every spec imports `@rbxts/jest-globals`, so each spec file after the first fails at that import. With the set-up file taken out of the harness, 1 of the 3 spec files of a new game passed. The set-up file clears those entries of `_G` before each spec file.
- **Nest Raid has the same harness without the set-up file.** It has one spec file, so [trial E3](../trials/README.md#trial-e3-the-tests) did not meet the error. In a scratch copy of Nest Raid with three spec files, the first passed and the two others failed with this error. The run did not change `game/`.
- **`bun run test` fails when a test fails.** The harness of the template raises an error when a test fails or when no test ran, and ree then exits with 1.
- **A broken game fails the check.** A wrong expected value in a spec failed `test`, and a type error failed `compile`. Each time the check exited with 1.
- **A step needs more than an exit code.** A wrong `ree` first on the path failed `tools`. A source file that `tsconfig.json` excludes failed `compile`. A suite with another name than its spec file failed `test`.
- **jest-roblox is not in the template.** It runs the same specs in Studio, and this run could not start Studio to check it.
