# The game template

`template/game/` holds the files of a new game. A new game is a copy of that folder. It uses the libraries of [Nest Raid](../games/nest-raid/README.md) at the same versions, without the two save libraries. It adds [rbx-log](https://github.com/roblox-aurora/rbx-log) 0.6.3 for logs.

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
| `lint` | `bun run lint` | oxlint reports 0 findings, and it read at least as many files as `src/` holds source files. |
| `test` | `bun run test` | The Jest report holds one suite with the name of each spec file of `src/`, at least one test, and no failed test. |

## What a new game holds

The starter game is a counter. One button adds one to a number that every player sees. The counter shows one pattern for each library, and a real game replaces it.

- **One pure module holds the rules.** `src/shared/state.ts` takes a state and a command and returns the next state.
- **One Flamework service owns the state.** It keeps the state in a Charm atom, and charm-sync sends it to each client through a Tether message. One Janitor for each player stops the sync when the player leaves.
- **A Vide HUD shows the state.** It reads the atom through vide-charm and moves the number with a Ripple spring.
- **Every text that a player sees goes through one function.** `text()` of `src/shared/text.ts` reads a table of texts, and a wrong key is a compile error.
- **Each log event prints as one JSON line.** `startLog` of `src/shared/log.ts` gives rbx-log one output. It prints `@log` and the event as JSON.
- **Specs sit next to the code, in any of the three folders.** `test.project.json` mounts the server, shared and client folders for Jest. The Rojo project of the game leaves the specs out.
- **The scripts of `package.json` are the commands.** `check.ts` runs `bun run compile`, `bun run lint` and `bun run test`, as an agent does.

`template/game/AGENTS.md` gives the rules of a new game to the agents that work in it.

## Result on 10 December 2026

A new game compiles with no error, passes lint with 0 findings in 14 files, and passes its 5 tests in 3 spec files. Each time below is the range of three runs on the laptop of the trials, with Studio closed.

| Step | New game on drive D | New game in the Windows temp folder | Later check of the same game on drive D |
|---|---|---|---|
| `create` | 0.02 s | 0.03 to 0.04 s | |
| `install` | 0.4 to 0.6 s | 2.6 to 3.1 s | |
| `tools` | 0.2 to 0.3 s | 0.3 s | |
| `compile` | 3.2 to 4.0 s | 8.1 to 9.7 s | 2.6 to 3.5 s |
| `lint` | 0.3 to 0.4 s | 0.8 to 0.9 s | 0.3 s |
| `test` | 0.3 to 0.4 s | 1.6 to 1.9 s | 0.3 s |
| Total | 4.8 to 6.0 s | 14.0 to 16.6 s | 3.3 to 4.1 s |

- **No play in Studio checked the template.** The run that built the template had no Studio. The compile and the tests prove the build and the pure modules. Nothing proves yet that the HUD shows, that the button works, or that two clients stay in sync.
- **The Windows temp folder is about three times slower.** `check.ts` creates its game there by default. `install`, `compile`, `lint` and `test` all take longer there. The run did not look for the cause. `--dir` chooses another folder.
- **`install` ran with a warm cache.** Bun already held every package. A first install on another computer downloads them.
- **Without `test/jest-setup.luau`, only the first spec file passes.** Jest gives each spec file a new roblox-ts runtime. A runtime refuses a module that an earlier runtime registered in `_G`, with `Invalid module access! Do you have multiple TS runtimes trying to import this?`. Every spec imports `@rbxts/jest-globals`, so each spec file after the first fails at that import. With the set-up file taken out of the harness, 1 of the 3 spec files of a new game passed. The set-up file clears those entries of `_G` before each spec file.
- **Nest Raid has the same harness without the set-up file.** It has one spec file, so [trial E3](../trials/README.md#trial-e3-the-tests) did not meet the error. In a scratch copy of Nest Raid with three spec files, the first passed and the two others failed with this error. The run did not change `games/nest-raid/`.
- **`bun run test` fails when a test fails.** The harness of the template raises an error when a test fails or when no test ran, and ree then exits with 1.
- **A broken game fails the check.** A wrong expected value in a spec failed `test`, a text written directly in the HUD failed `lint`, and a type error failed `compile`. Each time the check exited with 1.
- **A step needs more than an exit code.** A wrong `ree` first on the path failed `tools`. A source file that `tsconfig.json` excludes failed `compile`. A suite with another name than its spec file failed `test`. A `src` folder that the lint configuration ignores failed `lint`.
- **jest-roblox is not in the template.** It runs the same specs in Studio, and this run could not start Studio to check it.

## Lint rules

[oxlint](https://oxc.rs/docs/guide/usage/linter) 1.97.0 runs the lint rules of a new game, with `bun run lint`. The configuration is `.oxlintrc.json`. The file `lint/hephaistos.mjs` is an oxlint plugin that holds the one rule that oxlint does not have.

| Rule | What it rejects |
|---|---|
| The `correctness` rules of oxlint | Code that is wrong or useless, such as a variable that nothing reads. |
| `hephaistos/no-raw-text` | A text written directly in a `Text`, `PlaceholderText`, `ActionText` or `ObjectText` property. The text must come from `text()`. |
| `no-restricted-imports` | An import of Jest or of a spec file in a file that is no spec. The place of the game holds no test code, so such an import fails when the game runs. |

Lint has no rule for an import across the server, shared and client folders, because the roblox-ts compiler already rejects it. Client code and shared code cannot import server code, and server code and shared code cannot import client code.

```sh
cd template
node rules.ts    # proves that lint and the compiler reject each file of template/fixtures/
```

`rules.ts` creates a new game and adds the bad files of `template/fixtures/` to it. It passes when one lint run reports each rule on exactly the expected lines, and when the compiler rejects each of the four imports. On 10 December 2026 every fixture passed. The text fixture sets a text property 13 times. Lint reported the 8 lines that write a text directly, and the other 5 are valid. It reported the 5 imports of the import fixture. The compiler gave one error for each of the 4 import fixtures.

- **The text rule reads only the value of the property.** It follows both sides of a condition, a concatenation, and the values that a function returns. It does not read a comparison, a lookup key or the arguments of a call. It does not follow a variable. So a text that comes from a constant or from `string.format` passes.
- **The text rule accepts any function named `text`.** It does not check that the function comes from `src/shared/text.ts`.
- **The plugins of oxlint are in alpha.** oxlint states that the plugin interface can change in any release. The template fixes oxlint at 1.97.0.
- **The `Vide` import has an exception.** oxlint does not read the JSX factory in `tsconfig.json`, so it reports the `Vide` import of a `.tsx` file as unused. The configuration excepts that one name.
- **No rule covers the saves.** The template holds no save code yet.

## Cost of a lint run

One lint run takes 0.30 s on a new game and 0.33 s on Nest Raid. Most of that time starts processes and loads the plugin. oxlint without the plugin adds about 0.03 s to an empty Node start.

```sh
cd template
node lint-cost.ts                  # 10 rounds of each variant, on four sizes of game
node lint-cost.ts --dir <folder>   # the same in an empty folder that you choose
```

`lint-cost.ts` creates one game from the template and lints it. It then replaces `src/` with a copy of the source of Nest Raid, and then adds 10 and 40 more copies of that source, as [trial E2](../trials/README.md#trial-e2-the-compiler-and-the-libraries) does. Nest Raid has no lint configuration, so its source runs under the rules of the template. The script reads `games/nest-raid/src` and never writes to it. A run counts only when its report parses, and every run of one variant must report the same files and the same findings. The script writes its result to `template/results/`, which git ignores. The result holds the folder of the run and says whether Studio ran at the start and at the end.

Each time is the median of 10 runs with the range, on the laptop of the trials, on drive D. Studio was closed at the start and at the end of the measurement.

| Measurement | New game | Nest Raid | With 10 copies | With 40 copies |
|---|---|---|---|---|
| Files that oxlint read | 14 | 21 | 211 | 781 |
| Lines of TypeScript | 205 | 1,432 | 15,752 | 58,712 |
| Findings | 0 | 20 | 220 | 820 |
| `bun run lint` | 301 ms (292 to 367) | 331 ms (318 to 420) | 426 ms (391 to 559) | 519 ms (496 to 571) |
| oxlint started by Node, without Bun | 173 ms (170 to 204) | 205 ms (199 to 219) | 295 ms (269 to 357) | 389 ms (367 to 443) |
| The same without the plugin | 84 ms (82 to 91) | 86 ms (80 to 102) | 100 ms (93 to 148) | 114 ms (110 to 122) |

In the same rounds, `node -e ""` took 57 to 64 ms and `bun --version` took 107 to 118 ms, as medians for each size.

How to read these numbers:

- **Each number is the time of a whole command.** The script times commands from outside. A difference between two rows is the cost of everything that the slower command does and the faster one does not.
- **Starting processes and loading the plugin take most of a run.** For Nest Raid, `bun run lint` takes 126 ms more than oxlint started by Node. The plugin adds 119 ms, and that holds the work for its 20 findings. On a new game with no finding, the plugin adds 89 ms. oxlint without the plugin takes 28 ms more than an empty Node start. Those 28 ms hold the start of oxlint, the reading of 21 files and the built-in rules.
- **A file costs about 0.25 ms in the copies.** From 21 files to 781 files, a run grows by 188 ms, and the findings grow from 20 to 820. Without the plugin the run grows by 28 ms. So the plugin is the part that grows with the game. The copies hold the same code, so these two sizes give no rule for a real game.
- **Lint is less than a tenth of a check.** A later check of a new game takes 3.3 to 4.1 s, and 0.3 s of it is lint.
- **Nest Raid writes 20 texts directly.** 13 are in `src/client/hud.tsx` and 7 in `src/server/world-view.ts`. It has no other finding.
- **The first run after an install is slower.** It took 0.37 s on drive D and 1.0 s in the Windows temp folder. Later runs differ less. A measurement in the temp folder gave medians of 320, 342, 448 and 531 ms for the four sizes.
- **Studio slows a lint run.** In one measurement, Studio was open at the start and closed before the end. Its medians were 401 ms on a new game and 448 ms on Nest Raid. That measurement is not in the table.
- **`bun` is a shim on this laptop.** The `bun` command on the path belongs to vite-plus, and it starts the real Bun. In a separate timing of 10 runs, the real Bun started in 42 ms and the shim in 172 ms. So a part of the 126 ms of `bun run` belongs to this laptop and not to Bun.
- **The run with 10 copies has the widest range.** Its range is 391 to 559 ms on drive D.
- **The larger games are synthetic.** Each copy holds the same code, so each copy has the same 20 findings.
