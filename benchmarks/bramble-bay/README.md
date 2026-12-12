# Bramble Bay

Aim a berry at Pippin from the dock. Three catches unlock the nest. Carry an egg over the bridge and get home before time runs out. The [game guide](game/GAME.md) covers controls, rules and test probes.

## Play and test Wave 1

On Windows x64, run `vp install` once at the repository root, then `pnpm run benchmark`. Use the pinned pnpm runner for these scripts. The Windows job created by `vp run` prevents Forge from starting a detached Studio session.

The app opens a separate local profile with Bramble Bay and two threads. Select a thread, click **Open Studio**, wait for the connection and use **Play** in Studio. The island is constructed when the server starts. An empty edit viewport before Play is expected.

Every thread has its own Git branch, game files and Studio session. Try these two requests in their respective threads. Sending them uses your own provider accounts. Review each edit and tool request in the app.

| Thread                     | Task                                                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Feeding and aim · Codex    | Change only `catchRadius` to 4.125 in `src/shared/config.ts`. Build, then read the synced config module in Studio. Leave the change uncommitted. |
| Nest rewards · Claude Code | Change only `eggTrust` to 13 in `src/shared/config.ts`. Build, then read the synced config module in Studio. Leave the change uncommitted.       |

Open **Thread changes** in each thread. Each diff should show only its own change. Check `ReplicatedStorage.TS.config` in the corresponding Studio and confirm the other value is unchanged. Stop one session and query the other again. On a low-memory machine, run the two Studio checks in sequence and record that parallel Studio operation remains untested.

To test session recovery and live sync, restart the app, reopen each thread’s Studio and run a second round with both open. Change the radius from 4.125 to 4.25 and the reward from 13 to 14. Each agent should build again and query the synced source. Expect the Codex pair to be 4.25 and 6, and the Claude pair to be 3.65 and 14. Compare the hub’s Studio source SHA-256 with the corresponding compiled module in `out/shared/config.luau` using LF line endings.

The launcher keeps your edits between runs. For a separate trial with clean threads, run `pnpm run benchmark --fresh`. Each trial gets a new profile and leaves the original alone. It prints the profile and a local Rojo place under `.hephaistos/bramble-bay/<source digest>/`. Changes to the game or pinned starter produce a different profile. The main development profile and the ordinary new-game template stay separate.

## Repeatable checks

The game uses the [locked starter](../../packages/game-template/template/) for its compiler, build configuration, packages and agent skills. The source in `game/` replaces the starter game and its scenarios. Edit the source here to change future benchmarks. Edits inside a generated worktree belong only to that thread.

- `pnpm run benchmark:prepare` creates the playable project, lints, compiles, runs the rule tests, builds the place and seeds both worktrees. It reuses a completed profile on subsequent calls.
- `pnpm run benchmark:verify` starts with a disposable project. It verifies that Claude and Codex threads share a project fact while both worktrees are clean. It also runs the offline gameplay harness, applies the two changes above directly, builds and retests each worktree and checks compiled values, separate diffs and an unchanged project. This measures the game and hub without model latency or subscription costs.
- `pnpm run benchmark:studio` adds a Forge-managed Studio check. It verifies both synced configs and runs their compiled rules. A throw four studs off target should land only in Codex. Banking an egg should pay 13 trust in Claude and six in Codex. It constructs each island in edit mode, checks named landmarks, captures the viewports and closes both Studios. When the hub has enough memory, it keeps both open, checks distinct processes and Rojo sessions, then checks the first thread again after closing the second. With both Studios open, it also compares simultaneous captures of the pier and the nest. The report records whether the run was parallel or sequential. Use `--sequential` to keep only one Studio open at a time. If Windows has less than 4.5 GiB free even before the first launch, `pnpm run benchmark:studio --sequential --confirm-low-memory` accepts the memory warning for one Studio at a time. `--confirm-low-memory` alone allows both Studios to run together. Windows can slow down if memory runs low. This is separate from the gameplay simulation.

The offline check needs Rokit and the pinned `ree` tool. Run `rokit install` in this directory for the optional headless tools. The launcher provisions pinned Bun and Rojo. First runs need network access to install the toolchain and game packages.

The Studio check also exercises **Map edits** through the desktop's RPC interface. It captures a new block, changes its size before approval, checks that the original review is refused, then recaptures and applies it. It checks the resulting file against the reviewed diff and verifies a single synced block, isolation from the other thread, and unchanged TypeScript and compiled code after a Studio script edit. A second capture collides with a competing file. The file and pending review must survive the conflict. A passing run records `verifiedMapReview: true`.

To try it manually, use **Map edits** beside **Open Studio** in a connected thread. Start a capture for `Pier`, then add a plain anchored block named `Pier` directly under `Workspace.Map` in Studio. Choose **Capture part**, review the diff, and choose **Apply to worktree**. Expect `map/Pier.model.json` in **Thread changes** and one Pier in Studio. Reopen **Map edits** to resume a pending review. **Discard review** leaves the Studio scene unchanged.

Each verification run prints its own report path. Compare the source digest, tool versions, place size, place SHA-256 and phase times in `report.json`. The launcher warms a private toolchain cache before timing starts. Project creation includes installation from that cache. The worktree time covers both checkouts. Build times include dependency verification, lint and compilation. Keep local Studio captures out of Git. No command publishes a place.

## Check M1 with three Studios

Run `pnpm run benchmark:m1` on Windows. The probe opens a separate game in a temporary profile and syncs a unique marker. A child process runs the Bramble Bay checks with both thread Studios open. A sequential run fails this check.

Three Studios can exhaust physical memory. Use `pnpm run benchmark:m1 --confirm-low-memory` only if you accept the launch warning and possible Windows slowdown.

Look for `studioMode: 'parallel'` and `verifiedMapReview: true` in the Bramble Bay output. Its report covers the two thread Studios. After both exit, the probe must read its original marker, capture its viewport and close its own Studio. The full command succeeds when it prints `Forge stopped. Studio PID exited.` and exits with code zero.
