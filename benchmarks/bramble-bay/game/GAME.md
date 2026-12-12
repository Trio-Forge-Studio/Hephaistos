# Bramble Bay

Feed Pippin, the red panda on a lily pad. Bank an egg and earn 24 trust to give Pippin a crown. Everything resets when you leave.

## Play

- Click or tap Pippin from the pier. Hold and drag to aim, then release to throw. On a controller, aim with the right stick and use RT. The dotted path turns mint for a likely catch and gold for a perfect one.
- Aim a little ahead of Pippin’s drift. A catch earns one trust, a perfect catch earns two and every third consecutive catch doubles the reward. A miss breaks the streak.
- After three catches, jump right across the gold steps. Enter the nest to spend those charges and take an egg. Follow the reversed arrows across the middle step and reach the sun mat within ten seconds. A fall or timeout costs the egg and streak. Returning earns six trust and hatches a chick on your first trip.

## Benchmark probes

The game uses the starter’s frozen dependencies. From a prepared copy, run `bun run lint`, `bun run build` and `bun test ./tests`. To exercise the compiled scripts with the benchmark’s pinned ree 0.20.0, run this from the same directory with that binary on PATH.

```sh
ree run --run-context loopback --rojo default.project.json --harness tests/loopback.luau --seconds 24 --client-profile '[{"identity":{"userId":41}},{"identity":{"userId":93}}]' --offline --physics on
```

Check for zero errors, `BRAMBLE_BAY_LOOPBACK_OK` and `@done`. The harness sends real remote requests, supplies touch positions to the client listeners, moves the two characters to checkpoints and checks both HUD scores. It cannot prove physical input, jumps, sound or avatar appearance. The boot scenario and HUD story live outside the place.

- In edit mode, `require(game.ReplicatedStorage.TS.world).buildBay()` creates or returns `workspace.BrambleBay`. Its landmarks include `Pippin.Mouth`, `Nest.Egg`, `SunstoneTrail` and `Home`. Call `lightBay()` from the same module for the play lighting.
- During play, the server publishes player attributes `Throws`, `Catches`, `Streak`, `Trust`, `Charges`, `Carrying`, `Deadline`, `Crossed`, `Eggs`, `Gain`, `LastResult` and `Revision`. Check `PlayerGui.BrambleBay.Hud.Trust` and `PlayerGui.BrambleBay.Guide.Hint` on each client.
- `src/shared/config.ts` holds tuning. `src/shared/rules.ts` contains pure transitions. The Flamework service in `src/server/bay.ts` checks each sender, increasing sequence number, finite aim bounds, cooldown, position and phase. A request to `ReplicatedStorage.BrambleThrow` takes a sequence number and a world-space Vector3. The server predicts the mouth at landing with `motion.targetAt(workspace:GetServerTimeNow() - workspace.BrambleBay:GetAttribute("TideEpoch") + config.flightSeconds)`. Only clients animate Pippin and the berries. The client controller drives the camera, effects and a Charm-backed Vide HUD.
