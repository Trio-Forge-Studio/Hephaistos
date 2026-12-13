# Multiplayer and filming

Run `pnpm run verify:media` from the repository root with Roblox Studio signed in and FFmpeg and ffprobe 9.0.1 on PATH. The hub builds a disposable starter, runs `duo` with an extra take from player 2, records a solo camera move and checks a fresh solo join. It closes the managed Studio and compiler before decoding both MP4s and checking the frame counts. It deletes the temporary game and media on exit.

## Two players in one server

Use the [duo scenario](../packages/game-template/template/scenarios/duo.toml) with the `playtest` tool. In a TOML scenario, set `players = 2` under `[settings]`. Each step targets player 1 unless it specifies `player = 2`. A screenshot step always captures both views. Include at least one such step and keep its name within 61 characters so the hub can add `p1-` and `p2-`. Device presets only apply to solo tests.

The [companion](../apps/studio-plugin/Companion.lua) asks Studio to start one server with two clients. The server binds each slot to a distinct player for the round and checks replies against that player's identity, sequence and round key. The report includes a server console and two client consoles. Each must contain its own marker for that round. If a client leaves or evidence is missing, the hub cannot award a pass.

The starter waits for both players to join, sets a shared attribute on the server and checks replication to both clients. Player 1 presses the counter button. The first HUD must show one and the second must still show zero. The test captures both views before returning to Edit.

On Windows, Studio opens three extra processes for the server and two players. The hub checks free memory **after** the original Studio opens. Two-player Play requires at least the **Studio memory threshold** in **Settings > Environment**. The default is 4.5 GiB. It reserves one multiplayer round at a time and blocks new Studio launches until the round ends. In early tests with 3.1 to 4.2 GiB free before the round, available memory dropped below 500 MiB. Close other sessions first. Cancelling a turn drains the round until Studio returns or the deadline expires.

Studio’s temporary image IDs are process-local. For multiplayer, each client briefly draws a unique color pattern at two opposite corners of the viewport. The hub uses Windows PrintWindow on Studio descendants of that thread’s managed process. It accepts a single matching viewport, verifies both corners on each frame and crops four pixels from the top and bottom. The server confirms the markers in step and player order before the hub saves anything. A missing, obscured or ambiguous marker prevents a pass.

The report keeps script errors from all three consoles. Even a Roblox startup error can fail the test. The starter explicitly selects `TextChatService` to avoid loading the legacy chat script.

## Record a take

The [film scenario](../packages/game-template/template/scenarios/film.toml) starts a camera tween, records three seconds and saves the final view. To record another scenario, add one standalone step like this one. Omit `player` for the first client.

```toml
[[step]]
id = "second-view"
player = 2
film = { seconds = 3 }
```

Choose 1 to 30 seconds. The recorder samples the viewport up to five times per second. A slow Studio may deliver fewer frames. The hub requires at least two frames from a consistent viewport and checks the frame count and timestamps before encoding. FFmpeg repeats frames to preserve timing in a silent 25 fps H.264 MP4. The hub checks the resulting stream with ffprobe.

Run the scenario on a clean commit for branch or publication review. Open the film in the review to play it or download a copy. The hub checks the round, thread, project, commit and file digest before serving it. The latest result for each scenario and player count replaces the previous one in review. Dirty runs still save files under `playtests/<round>/` in the hub data directory, including `report.json`, any screenshots and `take.mp4` for a successful take. Keep captures local. They can show the signed-in account.

## Windows verification

On 12 December 2026, `pnpm run verify:media` passed twice on the 15 GB laptop. The last run started the two-player scenario with 4,724 MiB free and dropped to 715 MiB free. The launch check leaves little headroom on this machine.

Both clients saw the replicated value and their respective counter values. The hub retrieved two distinct 619 × 652 PNGs from review. It recorded ten samples over two seconds from player 2 and eight samples over three seconds in solo Play. A subsequent `boot` passed. After pause closed Studio and the compiler, FFmpeg decoded 50 and 75 output frames respectively. Interruption and refusal under memory pressure are covered by server tests.
