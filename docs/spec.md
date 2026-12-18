# Rofoundry: product spec

**M5 is complete.** The [asset checks](#m5-acceptance-checks) passed, including live generation and an upload to Roblox inventory.

**M1 is complete.** Claude Code and Codex can work on one game in parallel. Each thread has a worktree, an on-demand Studio session, permission modes and usage totals. Both agents share project memory. The remaining M0 check needs a human to approve an upload to a real staging place.

The desktop creates and reopens projects and agent threads. Each thread has a Git worktree and a saved conversation. The server verifies ownership before each turn and issues a fresh MCP credential for the turn. Stopping a turn revokes the credential. By default the hub asks for permission before an edit, shell command or MCP tool call.

Run `vp run build` and `vp run smoke:project` to check creation and restart with a disposable project. Run `vp run smoke:project --wsl=Debian` to check the Linux Git repository, database and reopened thread. The check removes its Linux profile on exit.

To check a real Claude edit and build, run `vp exec node apps/server/src/threads/verify.ts`. This uses the local Claude login and incurs model usage. It approves only the fixture config edit and the build tool. Add `--studio` to open a managed Studio and authorize a read of the edited module. The check compares the source read through the companion with the compiled Luau, declines the reviewed commit and verifies that the server rejects an attempt to reuse the expired request.

Run `vp exec node apps/server/src/studio/verify.ts --recover` to test recovery after the owner exits. The probe checks that the hub stops the owned Studio session and reuses the unchanged companion installation for the next launch. It verifies source sync, edit-mode Luau, logs, a viewport capture and the status panel.

Use [Bramble Bay](../benchmarks/bramble-bay/README.md) to compare Wave 1 builds and exercise isolated worktrees on a playable game. `pnpm run benchmark` opens a separate desktop profile. `pnpm run benchmark:verify` tests a clean copy without sending any model prompts.

## What it is

Rofoundry is a desktop hub where coding agents build a Roblox game and check their work before a human publishes it. The hub holds each game's project, agent threads, memory, and verification reports. Windows on Hezaerd's laptop comes first. [Commercial use](#commercial-use) lists what a wider release needs.

[Vibestarter](https://vibestarter.pro) is the comparison. Rofoundry gives each agent thread its own worktree and Studio session so threads can work on the same game at once. The playtest tool decides the verdict and records the evidence for every fact behind a PASS. [Lessons](lessons.md) records how the first Hephaistos proved those facts.

## The loop

1. **Create.** Make a new game from the template in one click.
2. **Spawn.** Start one or more agent threads on the game, each with a task.
3. **Build.** Each agent writes code in its own worktree. Rojo syncs the build to that thread's Studio. The agent controls that Studio through the hub's tools.
4. **Check.** The playtest tool runs a scenario in Studio and returns a verdict with evidence.
5. **Ship.** You review the build and approve publication to Roblox.

## Principles

1. **A claim needs evidence.** A passing playtest report shows what the tool observed in Studio.
2. **The server owns managed Studio sessions.** Agents use the tool gateway to ask for a session. The server starts and stops its sessions through Forge.
3. **Sync and Studio tools pair independently.** Rojo applies the worktree build. The Rofoundry companion plugin handles Studio tools. The server verifies both connections before it runs a tool against the synced place.
4. **A human approves publication.** An explicit Accept in the hub authorizes each Roblox upload.
5. **The hub checks exact versions.** Pin every dependency and external tool and rerun its checks when it changes.
6. **Agent adapters are interchangeable.** Claude Code and Codex implement the same interface.

## Architecture

The [Windows x64 installer](../README.md#build-and-release-the-installer) ships the desktop app and local server together. The desktop app owns the local server's lifetime.

Setup includes the English Electron resources and the Claude SDK JavaScript. The Windows server acquires Claude Code, Codex, the native dictation libraries and the story renderer independently on first use. Provider discovery only checks the cache and known local installations. A local CLI and its helpers must match the pinned files. Settings and the model picker offer installation when they are missing.

The installer build reads npm archive integrity from the lockfile and pins the RUR archive to a repository commit. The server verifies SHA-512 before extraction and checks the required files against build-time SHA-256 hashes before activating a download. It rechecks cached files after restart or when their metadata changes. Each tool lives under the profile's `toolchain` directory, keyed by archive digest so unchanged tools survive app updates. A replacement must pass verification before the previous version is retired.

The optional [WSL2 engine](../README.md#run-agents-in-wsl2) runs one persistent server inside the selected distribution. The Windows supervisor stages the bundled server, migrations and clean starter in a separate Linux profile for each desktop data directory. It pins the Linux Node version to Electron's Node version. It also downloads checksummed Linux x64 archives of transcribe.cpp 0.6.0 and koffi 3.5.0, so dictation runs on the Linux CPU. Git, agent CLIs, the tool gateway, SQLite, builds and file watchers run on the Linux side. The renderer connects through the existing authenticated loopback RPC. An engine change closes the old server before the window reloads. A failed Linux start returns to Windows.

Windows retains the Studio plugin, Forge session ownership, Rojo and native capture. The Linux server sends the initial build and subsequent file changes over the launcher's private pipes. Only the starter's `out`, `include`, `map`, `node_modules/@rbxts` and `node_modules/@flamework` trees feed the per-thread Windows mirror. Reopen Studio after changing the Rojo project. The Windows host uses the bundled starter lockfile for its own Forge installation. Studio actions refer to the active thread and session, and native capture uses the owned Studio PID.

| Path                     | Responsibility                                                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `apps/desktop`           | Electron main process, sandboxed preload, and React renderer. Owns windows, native APIs, and server supervision. |
| `apps/server`            | Effect 4 services. Owns SQLite, Git worktrees, Claude Code, the tool gateway and Studio supervision.             |
| `apps/studio-plugin`     | First-party Studio companion for the supervised edit place.                                                      |
| `packages/game-template` | Pinned game starter, project instructions, skills and a clean-copy build check.                                  |
| `packages/contracts`     | Effect schemas and RPC definitions shared by the UI and server.                                                  |

The React UI lives in `apps/desktop/src/renderer`. Vite builds it separately from the main process and preload. It ships with the shell and uses the preload to connect. A separate UI workspace would make sense if another client needed its own build and release cycle.

### Desktop and server lifecycle

Electron takes the single-instance lock for the data directory. It starts the server with its own executable under `ELECTRON_RUN_AS_NODE` and passes the data directory in `ROFOUNDRY_HOME`. The server binds an ephemeral port on `127.0.0.1` and applies pending SQLite migrations before accepting RPC calls. It sends the port and a fresh random credential over the private parent-child IPC channel.

The sandboxed preload exposes bootstrap, a native folder picker, the staging confirmation dialog and desktop update controls. Only the main frame of the app's own window can retrieve the connection and desktop versions. The renderer presents the credential as a WebSocket subprotocol on `/rpc`. The server rejects an upgrade without the current credential. Effect RPC carries project data directly between the renderer and server. Reserve Electron IPC for startup and native desktop actions.

If the server exits unexpectedly, the desktop retries once and reloads the same window with a new connection. A second failure ends the app with an error. When the last window closes, the desktop disconnects and waits for the server to exit. Losing the parent connection also shuts down the server. The server stops its agent processes and saves eligible turns for the next launch.

A build uses the `dev` channel unless the release workflow sets `ROFOUNDRY_RELEASE_CHANNEL` to `canary` or `stable`. Settings > About shows the channel next to the app version.

The packaged Windows app uses electron-updater with the per-user NSIS installer. It reads a generic feed at `https://download.rofoundry.com/win`, an R2 bucket in the production Cloudflare account, so updates do not depend on the repository being public. The Stable track reads `latest.yml` and the Canary track reads `canary.yml`. The main process checks at startup and every four hours. It owns the download across window reloads and server recovery. Development and smoke runs skip updates. Only the trusted main frame can request a check, change the update track or restart. Settings > About saves the track for the install. It defaults to Canary for a `-canary.` version and Stable otherwise. Canary includes prereleases from `main` and every stable release, because a stable release rewrites `canary.yml` too. Switching tracks starts a new check and never downgrades the app. Switching back to Stable waits for a higher stable version. The track is locked during checks and downloads and while an update is ready. A normal quit installs a ready update silently.

**Restart to update** works during agent turns. A staging upload blocks the restart until the user retries after the upload finishes. The desktop waits for the server to save eligible turns and exit before it starts setup. The new version opens automatically and follows the usual [thread recovery rules](#agent-orchestration).

### Windows releases

Run [Windows release](../.github/workflows/release.yml) on `main`. A Linux job decides whether to build and which version, so the half-hourly schedule spends no Windows minutes when nothing is due. The Windows job builds the commit it chose, smoke-tests the packaged and installed apps, then publishes the unsigned Windows x64 installer and its `.exe.blockmap` to the downloads bucket. It uploads the files first and the feed last: a canary writes `canary.yml`, and a stable release writes `latest.yml`, `canary.yml` and the fixed link `Rofoundry-Setup-x64.exe` for the website. The job then reads every file back from `download.rofoundry.com` and fails if one is missing or stale. It refuses to rebuild a version that a feed already serves. It then deletes the files of every canary but the newest 20, as [Downloads](cloud-deploy.md#downloads) explains. Only then does it create the GitHub release, whose tag records the version for the next run. The release still carries `latest.yml`, and a canary's carries `canary.yml`, for builds from before the bucket. They read the GitHub feed and stop updating once the repository is private. Only builds in `Trio-Forge-Studio/rofoundry` receive the selected channel stamp and upload to the bucket. Forks build as `dev`.

- **Canary.** Every half hour the workflow checks for new commits on `main` and a gap of at least six hours since the last canary was published. Set the repository variable `PAUSE_CANARY=true` to pause scheduled builds. Dispatch `channel=canary` to build immediately, even while paused. The workflow takes the next stable version from `apps/desktop/package.json` and adds `-canary.YYYYMMDD.N` only in the build checkout. The UTC date and a counter starting at 1 give each prerelease a higher version.
- **Stable.** Dispatch `channel=stable` to rebuild the commit tagged with the highest published canary version as `vX.Y.Z`. Pushing a tag starts no build. The channels share a queue, and each new canary must preserve the previous build's database migrations. Stable cannot skip back to an older canary, even if the newest one was pulled.
- **Next version.** After stable, the workflow commits the next patch version of `apps/desktop/package.json` to `main`. If `main` changed that file since the read, the commit fails: re-run the job or raise the version by hand. Raise it by hand for a minor or major release, and for the first canary. A canary with the same base as an existing stable release sorts below it, so a scheduled run skips and a manual run fails until the base is higher.
- **Cloud origin.** The build step stamps the repository variable `ROFOUNDRY_CLOUD_URL` into both channels. It holds the production Worker's origin, `https://api.rofoundry.com`, with no path. A build made without it sends no [traces](telemetry.md) and cannot [sign in](cloud.md#desktop-sign-in).

To pull a bad canary, pause the schedule, then upload the previous canary's `canary.yml` from its GitHub release over `win/canary.yml` in the bucket, so no other install picks up the bad one. Remove its GitHub prerelease while keeping its tag. The tag reserves the version and protects migrations already installed. Fix forward on `main`, manually dispatch a replacement canary and verify it before resuming the schedule or promoting stable. Removing a release cannot roll back installed copies.

### Internal diagnostics

The Electron main process, renderer and server each keep their last 256 log entries and 256 completed spans in memory. These local records disappear when the runtime stops. On stable and canary builds with a cloud origin, the local server also sends scrubbed spans through Rofoundry’s Cloudflare Worker to Axiom by default. Turning off **Share performance traces** in **Settings > General** stops export and clears the queue immediately. See [Telemetry](telemetry.md) for the fields and other opt-outs.

Inside an Effect with the app's services, import `Diagnostics` from `@rofoundry/contracts/diagnostics` and read `yield* Diagnostics.use((service) => service.snapshot)`. Match `traceId` across the renderer and server, then follow `parentSpanId` to see which operation started each span. Times and durations are in milliseconds. Agent turns and tool calls also record the thread ID.

Use a stable operation name such as `ProjectStore.list` with `Effect.fn` or `Effect.withSpan`. Keep user input and credentials out of span names. Use `log` from the same module for named events. The logger discards free-form messages, annotations and error details.

### Desktop workspace

**Assets → UI** lists Vide and UI Labs stories in the chosen worktree. Native RUR 0.20.0 renders catalog thumbnails. The server prepares a temporary bundle for the open preview and serves its parts on the authenticated loopback while the story stays open. The desktop's `story:` protocol forwards them to RUR Web, which runs Luau and renders to WebGL2 inside Electron. The Linux engine runs the Linux build of RUR. The supervisor stages the renderer's tools once for each archive, and setup downloads the pinned binary. Studio's fonts come from the Windows install through the drive mount. Linux thumbnails need a Vulkan driver such as Mesa's `mesa-vulkan-drivers`. Comment mode pauses the story and uses its draw order to select an instance. **Add to draft** appends the selections and notes to the source thread without sending a message. The preview does not count as Studio playtest evidence.

After a build, run `vp run smoke:project --stories=light` or `vp run smoke:project --stories=dark` with Studio installed for local fonts. Add `--packaged` to exercise the [renderer download](../README.md#preview-a-vide-story) in a Windows installer build. The check clicks the starter counter, verifies that the count repaints and adds two comments to an existing draft.

Run `vp run smoke:project --wsl=Debian --stories=light` or use `--stories=dark` for the same check on Linux. Both engines must decode the gallery thumbnail and open the interactive story, so the distribution needs its Vulkan driver.

The **Threads** tab restores each project's mosaic. Without a saved layout, it opens up to three recent threads. Each panel has its own transcript, composer, model settings and approvals. The composer identifies the model. Replies omit the provider and model names.

Drag a header to swap panels or dock one at an edge. Drag a divider to resize the panels, or use the arrow keys while the divider has focus. Double-click a divider to balance the split. Double-click a header to focus a thread and use the tabs to switch threads. Escape restores the mosaic.

**Panel actions** lets you split right, split below or hide a panel. Hiding a panel leaves the agent running. **Thread history** lists saved threads and hidden drafts and opens **Project memory**.

The local Electron profile stores panel positions, divider proportions, the active panel, focus mode, composer settings and unsent text. Reopening the app restores hidden drafts and unsent replies without sending them. Clearing a composer or successfully sending its message removes the saved text. Drafts use the profile's local storage and have no separate encryption.

The desktop can create a game in a new folder, list saved projects and reopen them after a restart. The Windows title bar contains project tabs. The desktop restores the open tabs and active project on restart. Closing a tab leaves the project and its threads intact. Press Ctrl+, for Settings. About combines versions from the desktop with Node, SQLite and storage paths from the server. The first client runs inside Electron. Standalone browser access, remote environments, and mobile clients are outside this scaffold.

Press Ctrl+K or Cmd+K to search for tools and destinations. Use the arrow keys to select a command and press Enter to run it. With a project open, you can jump to **Threads**, **Map**, **Assets**, or **My Game**.

**Map** shows the game at the center of a graph. Colored branches group features by what players do or see. Select a group to browse its features, or select a feature to read its description and follow its connections. Search jumps to a node. **Connections** shows all links between features. Drag to move nodes or pan, scroll to zoom, and use **Fit map** to reset the layout.

Agents maintain feature names, groups, descriptions, and links in the game files. The server scans the project or the selected thread's verified checkout. Older projects use their existing system names to infer features and groups. Their descriptions stay blank until an agent adds them. The map flags partial scans and unresolved links.

Type an expression such as `(120 + 30) * 4` or `200 * 15%` to calculate in the palette. Type `30000rbx to eur`, `$20 to GBP` or `50 EUR in Robux` to convert currencies. Change either currency or swap them in the result. Press Enter to copy the number.

RBX uses [Roblox's standard DevEx rate](https://en.help.roblox.com/hc/en-us/articles/13061189551124-Developer-Exchange-Help-and-Information-Page) for Earned Robux. Choose the US 18+ rate for eligible purchases or the legacy rate for older earnings. Reverse conversions show the equivalent Earned Robux at that rate. Roblox sets separate retail prices.

Arithmetic and RBX to USD work offline. For other currencies the server requests [Frankfurter reference rates](https://frankfurter.dev/) without sending the expression or amount. The palette shows the rate dates. If a refresh fails, it marks the last available table as offline. The initial offline table is from [11 December 2026](https://api.frankfurter.dev/v2/rates?base=USD&date=2026-12-11).

Each project tab counts agents that are running, waiting for permission, or done. Each thread counts once, including subagents. A successful turn counts as done until the next turn starts or the server restarts. Failed and stopped turns leave the counts.

A new project and the **New thread** button open a composer. Click the model name to search models, browse providers, or open favorites. Hover over the bars in a model row to preview its reasoning effort. Click a bar to choose the model and effort together. To change only the effort, click or drag the bars beside the model name in the composer. The arrow keys also adjust a focused meter. Each model offers its own effort levels. The picker starts at the reported default, then Medium or the first available level if the provider supplies no default. Models without a choice of levels have no effort control.

The first message creates the thread and its worktree. The thread keeps its starting model, effort, and permissions across restarts. The server shows a short title from the message while the text model generates a title from the project name and first prompt. This separate request uses model credits. If it fails, the original title stays in place. Later messages leave the title unchanged.

**Settings > Providers > Suggest next prompt** is off by default. When you turn it on, Claude or Codex can predict your next message after a successful turn. Each prediction makes an extra request that counts toward your plan. Claude skips the first turn. You can send another message while a prediction is pending.

The suggestion appears in the empty composer. Press Tab to put it in your draft, then edit or send it as usual. Press Escape to dismiss it. Typing hides the suggestion. The hub keeps suggestions out of the saved conversation and saves the text as a draft only after you accept it.

Hold Right Alt in a composer to dictate. A preview shows the words while you speak. Release the key to insert the text at the cursor. Esc cancels. Parakeet Unified English 0.6B transcribes on this computer through transcribe.cpp. Download the model once on the **Voice** page in **Settings**, where you can also add your own words to the dictionary. The inserted text comes from one more pass over the whole recording. transcribe.cpp 0.6.0 ignores the dictionary words. A spelling fix applies them to the inserted text only, so the preview can spell them differently. It also joins the spoken words of a joined term, such as "replicated storage" for ReplicatedStorage: three words always, the words of your own term always, and two words of a built-in term after a word such as "in" or "with". It leaves "data store", "server storage" and "run service", which are also plain English. The server runs the engine in a separate child process. Under the WSL2 engine, transcription runs on the CPU. Only the main frame of the hub's own window can use the microphone. No page can use a camera.

**Clean up transcripts** on the **Voice** page is off by default. When it is on, the final transcript goes to a model before insertion. The model is the text model unless you turn on a separate one in the **Cleanup model** row. Turning it on starts with the best model the cleanup eval measured that your enabled providers list, at the effort it was measured at, else the text model. The row names that suggestion until it is in use. The composer shows **Cleaning up…** with the text as heard, at the cursor's place when the transcript arrived. The cleaned text goes to that place, so text typed meanwhile stays where it was typed. Cleanup runs in the background. You can dictate again at once, in the same composer or in another one. Several texts can clean at once, and each one goes to its own place in the order it was spoken. Enter waits only for the texts of its own composer and then sends. If cleanup fails, times out or has no model, the hub inserts the text as heard and offers **Voice settings**. During cleanup, the mic button inserts the text as heard at once. Esc cancels a recording. With no recording, Esc inserts the focused composer's texts as heard and drops its pending send. Esc goes to an open dialog, menu or list first. The **Indicator** card chooses **Dashes** or **Dot scope** and **Island** or **Composer** for the recording indicator. The defaults are Dashes in the Island.

Dictation cleanup is an optional pass over the final transcript before it reaches the composer. The server drops hesitation sounds such as "um" and "uh", but keeps all-caps words such as "ER". It then sends the transcript, up to 1,500 characters of composer text on each side of the cursor and the dictionary words to the chosen text model, as a one-shot request like thread naming. `CLEANUP_CONTEXT_CHARACTERS` in the contracts sets that window for the renderer and the server. Only text goes to that provider, never audio. The request treats the transcript as data, and its instructions show examples of dictated orders that stay as text. It also says whether the insertion starts and ends a sentence. Where a capital letter follows the cursor mid-sentence, it leaves the end open, because the capital can start a sentence or a name, and the model decides from the text after the cursor. The model fixes punctuation and capitalization, writes dictated punctuation such as "colon" as symbols, removes filler, keeps words repeated for emphasis, keeps only the corrected version of a spoken self-correction, also inside a long dictation, formats a clearly dictated list and keeps paths and code as written. The server removes a code fence, tag or JSON object around the reply, and keeps quotes and labels, which speech can dictate. It drops a copy of the composer text at the start or end of the reply. It rejects an empty reply, unless only filler words such as "you know" or "so yeah" were heard, and then inserts nothing. It rejects a reply much longer than the transcript and a reply that repeats the composer text. It also rejects a reply that drops four or more of the spoken words and keeps less than about a third of them, such as "Yes" for "reply with only the word yes", unless the speaker took words back. It then applies the dictionary spelling fix again, with the word before the cursor. A path or identifier the transcript wrote keeps its case, a file extension stays lowercase, and inline code marks go unless the speaker said "backtick". Mid-sentence, the first word is lowercased unless it is "I", a dictionary term or a name the transcript shows. Where a sentence starts, a plain lowercase word is capitalized. A final period goes where text runs on after the cursor, and one is added where the sentence ends. The time limit grows with the transcript: `cleanupTimeoutMs` in the contracts allows 20 seconds and 8 more for every 1,000 characters, about twice what Codex took at low effort. When the provider fails, the error names the problem the provider reported, such as an overload, a usage limit or a model the account cannot use. Otherwise the server asks the provider for its status for up to 5 seconds, to name a signed-out provider. The renderer waits `cleanupWaitMs`, 5 seconds more than the server's longest answer. Each cleanup is an extra request that counts toward the provider plan. Cleanup does not use the speech engine, so it never blocks the next dictation. `node apps/server/src/speech/verifyCleanup.ts --provider claude` runs eighteen fixed samples through a real provider and prints each result, its checks and its latency. `node apps/server/src/speech/evalCleanup.ts --models claude:claude-haiku-5-5,codex:gpt-6-luna@low --out <folder>` compares models on the same pipeline. It runs the cases in `apps/server/src/speech/cleanupEval.json` for each model and effort, or for every listed model with `--discover`, and writes the results and a report ranked by hard checks, word error rate, answers, latency and cost to that folder. Each case is a dev case or a held-out test case, about a quarter of each category. Tune the instructions with `--split dev --instructions <file>` and measure the result on `--split test`, which the report ranks separately. `--replay <results>` runs the recorded replies through the current code again without a request, to measure a change in the code around the model.

Choose **Settings > Providers > Text model** to name new threads and worktrees across projects on this device. **Automatic** uses the thread provider's title model. If you choose a model, you can also set its reasoning effort. The selected provider receives the project name and first message for naming. The coding agent keeps its own model and effort. Hiding or removing the selected model or disabling its provider restores **Automatic**.

**Settings > Providers > 3D model** and the 3D model picker in Assets share one model and reasoning effort. Threads that call `asset_generate` for a 3D asset can override the default with `model` containing `provider`, `model`, and optional `effort`. Without either selection, threads use the six offline **Blender presets**. The creator has no generator menu for 3D. A selected model writes the script, and no model means presets. The server checks the choice against connected, enabled providers and visible models, including custom IDs.

The first turn starts on a temporary branch such as `rofoundry/thread`. When the provider returns a title, the server renames the branch to match it. For example, "Counter updates" becomes `rofoundry/counter-updates`. If that name is taken, the server tries `rofoundry/counter-updates-2`, then `rofoundry/counter-updates-3`. If title generation fails, the branch keeps its temporary name. Threads created with an explicit title use it immediately.

Older threads keep their UUID branches. The conversation header shows a label such as **Worktree · test-thread** for these threads. Hover over the label to see the actual branch name and worktree folder.

The server owns product operations. UI requests and agent tools use the same server services. The MCP gateway has its own credentials and permissions. An agent never receives the desktop credential.

### Settings and usage

**Settings > General** groups language, notifications, and privacy controls. Press `/` in Settings to search the sidebar. Press Enter to open the first match or Esc to clear the search.

**Settings > Studio Plugin** shows the installed version, file path and number of Studio sessions connected to this hub. **Check again** reads the installation without changing it. The page offers installation, updates or toolbar icon repair when needed. Turn on **Open panel on connect** to show the status panel in new Studio sessions. This switch defaults to off and applies to the current hub profile.

**Settings > Appearance** follows the system light or dark mode by default. The Default theme uses Rofoundry orange for controls in both modes, with a white transcript in light mode and a black workspace in dark mode. Indigo uses violet accents and Paper uses rose accents. Select a theme card for both modes or a single swatch for one mode. Create or duplicate a theme to change its colors. Import and export use JSON containing the name and both palettes. The desktop stores appearance preferences and custom themes on this device.

Scroll down in **Appearance** to **Interface** for contrast, glass opacity, chat width, thread history row spacing and branch visibility. Glass opacity defaults to 40% in both modes. Messages scroll behind the frosted composer, with room for the latest reply above it. Menus use a slightly stronger tint for readability. Set opacity to 100% or enable reduced transparency in the operating system for solid surfaces.

**Typography** controls the interface and monospace fonts, sizes and code wrapping. The default 16 px interface base gives messages and prompts 14 px text and the Comfortable chat column a maximum width of 736 px. Code defaults to 13 px. Each section has its own live preview and reset button.

Provider settings apply to all projects in the local profile. The desktop uses the pinned Codex app server and Claude Code CLI for local account status, sign-in and model discovery. Each provider owns its credentials. The provider panel saves display names, model visibility, favorites, ordering and custom IDs on this device. Favorites appear first. Fast mode labels reflect capabilities reported by the provider. Account changes and sign-out require confirmation because other apps can share the same CLI session. Each new thread selects an enabled provider. The provider stays with its worktree and session across restarts. Existing threads use Claude Code. Model, reasoning effort and supported fast mode can change between turns. The changes preview compares tracked files against the thread’s base commit and lists untracked files.

Ctrl+Shift+U opens Usage. Limits come from the connected accounts. Cost and Tokens summarize the selected providers’ local CLI sessions across projects. The server reads session files on demand and returns hourly token counts and model names. Conversation content stays out of these reports. Turning off usage access excludes that provider from new reports. The desktop shares account data between settings and limits, and shares each history period between cost and tokens. It keeps unused results for five minutes and refreshes results older than two minutes in the background on return. Refresh requests new data immediately.

The cost view estimates standard API prices using a [models.dev](https://models.dev/api.json) snapshot from 11 December 2026. Rates in `prices.json` are USD per million uncached input, cache read, cache write and output tokens, in that order. Estimates exclude speed and long-context premiums and do not represent subscription charges. Unknown models contribute tokens only.

### Projects

A project is one game. It has:

- **A folder on disk.** This is a git repository made from the template. The hub never stores its own state inside it, except for the agent instructions and skills it installs.
- **A record in the hub.** This holds the name, the folder, the Roblox universe and place ids and settings.
- **A memory.** See [Memory](#memory).
- **Threads.** Each thread is one agent conversation with its own git worktree. Threads on one project can edit in parallel.

Open **Settings > Projects** to change a project's display name or icon. Renaming a project leaves its folder and thread worktrees in place. In **Choose icon**, search the Lucide catalog and select a preset color or use the last swatch for a custom color. You can also choose an emoji from the grid or paste one. **Save icon** applies the preview. **Choose file** imports a logo and saves a copy with the project record. **Reset** restores the folder icon.

New projects have no thread history artwork. In **Settings > Projects**, click **Choose artwork** to pick Sky castle, Alpine lake, or a PNG, JPEG, or WebP file up to 5 MiB. The desktop crops the image to 480 × 368 pixels and stores it in the local database. Turn off **Show thread history artwork** to hide the image without losing the selection. Choose **None** to clear the selection.

Under **Model for new threads**, search the enabled providers or choose a favorite. Selecting a model sets the project's default provider and shows its available effort levels. The same choices apply to provider defaults and title settings. **Provider default** clears the project override. The composer falls back to the provider preference if the model is unavailable. You can override these choices in the composer. Changing the project default leaves existing threads alone.

The hub keeps its data in the user's app data folder: `%APPDATA%\Rofoundry` on Windows.

### Agent runner

Each agent sits behind one adapter with these operations: start a thread, send a message, stream events (text, tool calls, file edits, cost), answer a permission request, interrupt, resume, and fork.

| Agent       | Library                           | Notes                                                                                                                                                                                    |
| ----------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code | `@anthropic-ai/claude-agent-sdk`  | Runs the Claude Code binary. Loads skills, memory and MCP servers like Claude Code.                                                                                                      |
| Codex       | Pinned `@openai/codex` app-server | Uses stdio. The server exposes dynamic tools through the thread’s MCP gateway. The adapter disables Codex plugins and checks that no other MCP server is active before sending a prompt. |

- **Permissions.** Hover over a permission icon or focus it to preview the mode. Click or press Enter to select it between turns. Approvals expire when the turn stops.
  - **Supervised** is the default. The hub asks before file edits, commands that need approval, and Rofoundry tool calls.
  - **Auto-accept edits** allows worktree edits. Commands and tools still require approval. If Codex can only open a read-only sandbox, the hub asks before edits too.
  - **Auto** uses Claude's classifier or the Codex automatic reviewer. The hub asks when automatic review is unavailable. Codex still asks before Rofoundry tool calls.
  - **Full access** allows commands, edits, and tools without routine prompts. Commands can affect files outside the worktree. Publishing still requires human approval.
- **Parallel threads.** Any number of threads can run, each with its own Studio when it needs one. See [Studio supervisor](#studio-supervisor).
- **Sign-in.** See [Commercial use](#commercial-use) before choosing how users sign in.

### Agent orchestration

Claude Code and Codex use the same Rofoundry tools. The server identifies the caller and its project from the active turn credential. A thread can contact any other thread in that project, including another agent's subagent.

Codex registers dynamic tools when it creates a session. Older Codex sessions can receive messages. Start a new Codex thread to call tools added since the session began.

Call `orchestrator_capabilities` to discover available provider and model IDs. The server checks connected accounts and applies the desktop's enabled providers, custom IDs and hidden models. The agent receives no account details or credentials. A custom ID still needs support from the provider.

Use `thread_launch` for independent work and `delegate_task` for a subagent. Both take `provider`, `model` and `task`. Each starts a new conversation in a separate Git worktree at the project repository's current commit. Include the context the recipient needs in the task. Uncommitted edits and the caller's conversation stay in the original thread.

Use `thread_list` to find recipients. Call `thread_send` with `threadId` and `message`. An idle recipient starts a new turn. A busy recipient handles messages in order after its current turn. Each turn uses the recipient's own session and last saved permissions. A message to a thread with Full access can run commands and edit files without another prompt. Open a thread with a pause icon to answer its permission request.

Call `thread_read` with `threadId` to read another thread's saved transcript on the same project. A page holds 20 turns, newest last. Pass the returned `before` to read earlier turns. The result omits tool calls and usage, and a running turn appears once it finishes.

Type `@` in a composer to mention another thread on the project and pick its title from the list. The transcript and the agent's prompt keep `@<title>` as typed. The hub appends the thread ID of each mention to the prompt the agent receives. Select a mention in a sent message to open that thread.

The hub saves each message before it reports it as queued. **Stop** cancels the active turn and any messages waiting behind it. The hub never replays queued messages on restart.

By default, when you close Rofoundry during a turn, the server saves the partial reply and the provider session ID. On the next launch, the hub checks the worktree and provider settings. It asks the same agent to continue and check what already ran before repeating an action. The new turn keeps the model and permission mode and can use model credits. To disable this behavior, turn off **Settings > Providers > Continue threads after restart**.

The hub skips turns you stopped, turns waiting for approval, and turns without a confirmed provider session. Stopping a parent also prevents its outstanding delegated tasks from restarting. The hub continues the same task at most three times in five minutes. A crash that prevents a clean shutdown leaves unfinished turns interrupted. Approvals expire when the original turn ends.

When a delegated task finishes, the hub resumes its parent with the child's ID, status and final reply or error. A busy parent receives the result after its current turn and any earlier messages. The parent can end its turn while it waits. It does not need to poll or ask the child to send a second message. Each completion starts a turn that can use model credits.

If the notification exceeds 16,000 UTF-8 bytes, the parent gets a pointer to the full result through `task_status`. Only the parent can read that result. A subagent that delegates work of its own resumes to handle the answers before reporting its final result up the chain. Independent threads and later messages to an already completed child do not trigger another notification.

Stopping a child reports an interruption to its parent. Stopping a parent cancels queued notifications and suppresses future notifications from its outstanding children. Those children can still finish and the parent can read their results with `task_status`. Restarting the server never replays a notification. If the parent was already processing the report, its session can continue with the report in context.

Run `vp exec node apps/server/src/threads/verifyOrchestration.ts` with both accounts connected. This uses model credits. The check creates a disposable game, asks Codex to launch a thread and delegate to Claude, and verifies that the receiving thread echoes Claude's message. Claude's completion resumes the Codex parent automatically. The check reopens the database and verifies a single notification, the parent link, sender and exact reply.

### Thread rendering

Follow [T3 Code’s chat renderer](https://github.com/pingdotgg/t3code/blob/7fb43516ad2b6876ce1c31d1c187d9bb74961052/apps/web/src/components/ChatMarkdown.tsx) for Claude Code and Codex. Render replies as they stream and use the same renderer when reopening a saved thread. Keep the original Markdown available for copying. Show the source of an incomplete or invalid block while the rest of the reply stays readable.

- **Streaming.** The server groups assistant text for 50 ms from the first pending chunk. It sends pending text immediately before a tool event, permission request, error, interruption or turn completion. New Markdown blocks fade in once over 600 ms. Skip the fade for saved messages and when the user prefers reduced motion.
- **Markdown and code.** Parse Markdown with `@pierre/words` in WebAssembly. Convert the HTML into a sanitized syntax tree (HAST) and render it as React components with `hast-util-to-jsx-runtime`. Load `@pierre/highlights` on the first tagged code fence. Highlight the code as it streams and let the user copy the source. Keep untagged and unsupported languages in plain text.
- **Math.** Words renders inline TeX (`$…$` and `\(…\)`) and display TeX (`$$…$$`, `\[…\]` and fenced `math` blocks) as sanitized SVG. Each formula keeps its TeX label. Wide equations scroll within the reply. Code examples keep their literal delimiters.
- **Graphs and schemas.** Show the source of a `mermaid` block until its fence closes. Load [Pele](https://github.com/pingdotgg/t3code/blob/7fb43516ad2b6876ce1c31d1c187d9bb74961052/apps/web/src/components/chat/MermaidDiagram.tsx) and the parser for that diagram type on demand. Use KaTeX for `$$…$$` labels and sanitize the SVG and MathML with DOMPurify. Disable links and images. Let the user switch between the diagram and its source and copy the source. Wide diagrams scroll within the reply. Invalid diagrams keep their source visible.
- **Interactive HTML and Canvas.** Agents can preview a page, inspect the result and attach the finished page to their reply. Show it inline with an option to expand it. Run its JavaScript in a [sandboxed iframe](https://github.com/pingdotgg/t3code/blob/7fb43516ad2b6876ce1c31d1c187d9bb74961052/apps/web/src/components/files/BrowserDocumentFrame.tsx) with an opaque origin and no access to the desktop bridge, credentials or other threads. HTML in Markdown never runs scripts.

Check both providers with a streamed reply containing a table, highlighted Luau, a formula and a Mermaid diagram. Attach a Canvas chart with an interactive control. Reopen the thread after a restart and verify that the chart still responds, the page cannot call the desktop bridge and a malformed diagram leaves the rest of the reply readable.

### Thread usage

Each turn stores the provider’s reported token counts alongside its messages. The thread header totals fresh input, cache reads, cache writes and output across turns, including after a restart. Cost totals use only provider-reported USD, including the cost records from older Claude conversations. The Usage screen separately estimates local session costs at API rates.

### Memory

Each project has a memory that both agents read and write. It uses the same shape as Claude Code's memory: one fact per Markdown file with front matter, plus one index file.

- **Storage.** The files live in the hub's data folder for the project, not in the game repository, so private notes never reach a public repo.
- **Reading.** Each turn receives the most recent 8,000 characters of index entries, newest first. The index contains titles, kinds and IDs. Agents request individual notes with `memory_read` and search titles and content with `memory_search`. The pinned Codex CLI registers tools at session creation. Codex sessions started before Wave 2 receive the index but need a new thread for the new tools.
- **Writing.** The server takes the project from the active thread credential. An agent requests approval for `memory_write`, and the thread records a successful update. In Project memory, the user can search, add, edit and delete facts. The Project memory dialog shows the latest author and time. Updates and deletes require the current revision so concurrent writers cannot silently replace each other's changes. Each fact lives in a Markdown file under `projects/<project-id>/memory` in the app data folder. The server regenerates `MEMORY.md` from the facts.
- **Kinds.** Decisions about the game, conventions, lessons from failed checks, and pointers to external resources.

### Tool gateway

The server runs one MCP gateway over HTTP on `127.0.0.1`. Give each agent thread a credential scoped to that thread and revoke it when the thread ends. Derive the project and thread from the credential on each call. The gateway resolves the workspace and Studio from the server's ownership records.

| Tool                             | What it does                                                                         | Needs Studio |
| -------------------------------- | ------------------------------------------------------------------------------------ | ------------ |
| `build`                          | Compiles and lints the game. Returns structured errors with file and line.           | No           |
| `studio_query`                   | Reads the instance tree and properties of the edit place.                            | Yes          |
| `studio_run`                     | Runs Luau in the edit place.                                                         | Yes          |
| `studio_logs`                    | Reads the output of Studio.                                                          | Yes          |
| `studio_screenshot`              | Captures the viewport.                                                               | Yes          |
| `studio_audit`                   | Inspects a map, rig, asset or UI, or samples Edit-mode performance.                  | Yes          |
| `playtest`                       | Replays a scenario and returns PASS, FAIL or INCONCLUSIVE with reasons and evidence. | Yes          |
| `memory_*`                       | Reads, searches and writes the project memory.                                       | No           |
| `asset_list`, `asset_generate`   | Lists project revisions or proposes an asset for human review.                       | No           |
| `orchestrator_capabilities`      | Lists available providers and models for the caller.                                 | No           |
| `thread_launch`, `delegate_task` | Starts an independent thread or a subagent.                                          | No           |
| `thread_list`, `thread_read`     | Finds threads and reads their transcripts within the project.                        | No           |
| `thread_send`                    | Sends a message to a thread within the project.                                      | No           |
| `task_status`                    | Returns the status and result of a task to its parent.                               | No           |
| `html_preview`                   | Returns a screenshot, content height and console output for an agent to inspect.     | No           |
| `html_render`                    | Attaches an interactive HTML page to the current thread for inline display.          | No           |
| `publish_request`                | Asks the human to publish a build. Returns when the request is approved or refused.  | No           |

- **The verdict follows [Lessons](lessons.md#the-playtest-verdict).** The server's TypeScript service carries over the four facts behind a PASS, the named INCONCLUSIVE reasons, and their precedence. Run the same acceptance cases.
- **Scenarios keep the format of [Lessons](lessons.md#the-scenario-format).** The tool owns the control flow, and the file owns the Luau reads. They live in `scenarios/` in the game repository, outside `src/`.
- **The `studio_*` tools use the companion plugin.** The server sends each call to the companion connection owned by the authenticated thread.

### Playtest proof on Windows

Call `playtest` with `{"scenario":"boot"}` to run [boot](../packages/game-template/template/scenarios/boot.toml) in the calling thread's Studio. It checks that a player joins and sees the initial counter. [Loop](../packages/game-template/template/scenarios/loop.toml) saves the displayed count, clicks Add and compares the new HUD value with the increment configured on the server. It takes a screenshot before and after the click.

Format 1 defaults to one player. Set `players = 2` under `[settings]` to run [two clients on one server](multiplayer.md). A step can move the character with `goto`, activate a `prompt`, `click` a GUI element, `press` a key, `arrange` state on either peer, take a named `screenshot` or record a `film`. The report counts arrangements. Use `[luau]` for shared server and client definitions and `save` for values needed by later steps. Checks support Luau expressions, equality with TOML values and visible text in PlayerGui. A wait can compare server and client values. The first poll where every `wait_for` succeeds also supplies the `expect` results. The parser rejects unsupported settings, multiple actions in a step and duplicate step or capture names.

The hub waits for an error-free Forge build and compares Rojo script paths, classes and source hashes in edit mode and on the Play server. After Play it checks the files and the build start time again. Roblox adds scripts at runtime, so the server comparison permits extra scripts. The proof covers scripts only. The companion reads both consoles with fresh markers before stopping Play. Errors raised during shutdown can escape those reads.

Completed rounds keep the full manifests, scenario, observations and verdict in `playtests/<round>/report.json` under the hub data folder. A step lists its waits first, then its expectations. In solo Play the client captures each frame with `CaptureService`. After Play, the edit plugin reads the temporary images one at a time. The hub saves `<name>.png` next to the report and sends the PNGs to the agent. FFmpeg and ffprobe 9.0.1 encode and verify a local silent `take.mp4` when requested. A missing capture prevents PASS.

Run `pnpm run verify:playtest` with Studio installed and signed in. The check uses a disposable starter and two successive hidden Studios. It verifies the ten historical cases from [Lessons](lessons.md#the-playtest-verdict), repeats boot and loop on a kept session, and tests movement and a proximity prompt. It checks the hashes, markers, observations and images before deleting the test profile. The hub can attach Studio to its own running compiler and leave that compiler alive when Studio closes.

The [Windows acceptance check](../apps/server/src/playtest/verify.ts) passed all ten cases on 12 December 2026. Each completed round compared 143 scripts. The stale-place case changed the source of `ReplicatedStorage.TS.config` in Studio and stopped before Play.

| Verdict      | Cases                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| PASS         | Boot with a running compiler, a jump after Space, boot after restoring the script                                              |
| FAIL         | A false expectation, a timed-out wait, an error in the server console, an error in the client console                          |
| INCONCLUSIVE | A missing button and a throwing expression both gave `step-did-not-finish`. The changed script gave `place-not-current-build`. |

### Studio supervisor

- **Start Studio on demand.** The first Studio tool call starts a session for the calling thread. Each session has a worktree, a place file, a Forge session, a Rojo server and port, and a companion connection. Keep the session open until the thread ends or the user closes it.
- **Give each thread its own mutable state.** The server records the owning thread and session before launch and routes tool calls by that record. Scope process handles, build output, pairing data, and tool state to the session. Stage map exports separately for each worktree. The server acts only on Studios it started.
- **Session ownership.** The server serializes Studio launches. Ready Studios serve their own threads concurrently. Recovery checks one signed record per thread against the worktree and Forge session. It skips active threads and recognizes the earlier single-session record. In **Settings > Environment**, set **Studio memory threshold** to the minimum free memory for automatic launches and two-player Play. Each environment saves its own value. The default is 4.5 GiB, allowing 3 GiB for Studio and 1.5 GiB for Windows. Below the threshold, you can still confirm a manual launch. Existing sessions keep running.
- **Show each Studio.** The window identifies its project and thread. The UI shows each Studio's memory and the memory left, and warns before another launch when memory runs low. Two Studios ran together on the 15 GB laptop. With the NVIDIA shader cache cleared, one Studio used 2.1 to 2.9 GB of working set. [Memory findings](lessons.md#memory)
- **Track processes through launch and quit.** Run Forge as `bun x forge` at the pinned version, outside the Windows job object that prevented detachment in the first Hephaistos. Record launches in progress so the supervisor can handle an interrupted launch. Stop owned sessions when the server shuts down.
- **Report Studio updates.** If the Roblox installer interrupts a launch, show the update state and wait for recovery. [Studio launch findings](lessons.md#the-studio-loop)

### Rojo sync and the companion plugin

The first Studio prototype uses upstream [Rojo](https://github.com/rojo-rbx/rojo) 7.7.1 and the managed sync plugin provided by Forge 2.4.1. On a [direct Studio launch](https://github.com/christopher-buss/rbx-forge/blob/v2.4.1/docs/studio.md#managed-rojo-plugin), Forge prepares the managed Rojo plugin. Its launch script creates a marker. The managed plugin consumes the marker and acknowledges initial sync through Forge's callback.

The first-party Rofoundry companion plugin runs the hub's Studio tools. It queries instances and properties, runs Luau, reads logs, captures the edit viewport with `CaptureService`, and drives playtests with `StudioTestService`. Give the companion its own plugin identity, version, pairing handshake, and readiness signal. The plugin source lives in `apps/studio-plugin`. The hub installs and checks its version separately from Forge's plugin.

On Windows the hub installs one `Rofoundry.lua` in the user's local Roblox Plugins folder. It checks the bundled version and contents on startup and before a managed launch. An unchanged installation stays in place. The hub replaces an intact older copy atomically and leaves unfamiliar or locally edited files alone. If the installed plugin is newer, update the older hub before opening a managed Studio. Reopen Studio to load a plugin update.

Development and production share the installed file. The hub that pairs with each Studio selects its toolbar and panel color. Development sessions use the blue anvil and production sessions use orange. Studio starts with orange while waiting for a connection. Both toolbar images live in the registered Studio version's content folder when writable.

The installed file contains no session credentials. The companion shows Disconnected until it sees Forge's temporary launch marker. The hub validates the marker against the managed Rojo port. Both sides use the random callback key to select a loopback port and derive separate proofs for pairing, server identity and polling. The companion accepts commands only after checking the server proof. Closing a session or recovering after a crash leaves the installation in place. Recovery still removes temporary files identified by older signed ownership records.

For the prototype, confirm Forge readiness through that callback and companion readiness through its separate handshake. Change a file in the worktree and read the synced result through the companion in the paired place. Check Studio's localhost permission prompt, coexistence of both plugins, and clean teardown. Consider a Rojo or Forge change only after the prototype identifies a gap.

### Studio map edits

The worktree owns scripts and other code. In M1, the server stages supported Studio map edits outside the live worktree, then shows the diff before applying it. Never run whole-place syncback against a live worktree. A stale snapshot can replace newer worktree files. Record the source revision and file hashes. Report conflicts if affected files changed since the edit began. Keep the pending Studio edits available for review and leave conflicting files intact. Exports never write scripts or overwrite code. Research terrain separately before promising a round trip.

Wave 3 supports one new plain anchored block Part per review. Use a block without children, tags, attributes, joints, custom material variants or custom physics. New games and Bramble Bay mount `map/` at `Workspace.Map`. Existing projects need that mapping and `map/init.meta.json` with `ignoreUnknownInstances` set to `true`. In **Map edits**, choose a name before creating the part in the thread’s Studio. Capture reads the transform, size, color, material, collision, touch, query, shadow, transparency and reflectance properties. Review the proposed `map/<name>.model.json` diff and apply it or discard the review. Discard leaves Studio unchanged.

Each thread keeps one pending review in the local app profile. Capture requires the original Studio session. A captured diff can be reopened after a restart. Apply checks the Git revision, project and map metadata hashes, and name availability. It only creates a new file. The original Studio session also checks the captured instance and properties. A changed block requires **Recapture** and a fresh review. On conflict the pending diff remains available.

When Rojo sends the new file back to the original Studio, the companion checks the synced copy against the original. It removes the original from the scene in an undoable Studio operation only if it is unchanged and the two match. If it cannot confirm the handoff, the app reports the possible duplicate and keeps the approved file. Studio undo affects the scene only. Existing map file updates, deletions, lighting and terrain remain open.

### Toolchain manager

The hub installs and checks external tools at exact versions. On Windows x64 the hub downloads the pinned Bun and Rojo release archives directly, verifies their SHA-256 digests and checks both executable versions. This avoids GitHub API rate limits during setup. The template retains a Rokit manifest for standalone use.

| Tool                | Version | Use                                      |
| ------------------- | ------- | ---------------------------------------- |
| Forge (`rbx-forge`) | 2.4.1   | Managed Studio launches and sync plugin  |
| Rojo                | 7.7.1   | Worktree to Studio sync and place builds |
| roblox-ts           | 3.0.0   | Game compiler                            |
| Bun                 | 1.4.5   | Run Forge and game scripts               |

Upgrade a tool deliberately and rerun its acceptance checks.

### Skills and instructions

Each new game ships with Rofoundry game pack 1.3.0. The pack contains 17 original skills in both `.claude/skills` and `.agents/skills`. The two directories contain regular files so that Windows checkouts need no symlinks. The adapter directs Claude to read relevant skill files explicitly while keeping filesystem settings disabled.

- **`AGENTS.md` and `CLAUDE.md`** give the commands, the rules of the template and the tool list.
- **Engineering and Roblox skills** cover feature design, TDD, TypeScript, Luau, verification, player saves, server authority, publishing and game design. The public starter uses its own guidance. Private plugin content stays outside the repository.
- **Updates** apply to new games. Existing games retain their committed version until the user chooses to update.

### Game template

The starter lives in `packages/game-template/template`. The hub creates a temporary folder, installs the frozen dependencies with the private toolchain and commits the starter before moving it into place. The template starts from the old one (see [Lessons](lessons.md#the-game-template)): Flamework, Tether, Charm, Vide, Ripple, Janitor, rbx-log, ProfileStore behind an adapter, and oxlint with the `no-raw-text` rule. It leaves out the Jest specs and their ree runner until the offline checks come back, and it keeps the rules of the game in pure modules so that specs are easy to add then. It adds:

- `scenarios/` with a `boot` scenario that passes on a new game
- Purchases granted once and recorded in the save
- A config module for live values

### Branch review

**Review branch** shows the thread changes since its common ancestor with the checked-out project branch. **Approve and merge** fast-forwards that local branch to the reviewed commit. Both checkouts must be clean. The server verifies the worktree and checks both branch names and commits again before merging. Resolve divergence in the thread and review again. The hub never pushes the game or deletes its thread branch.

Playtest reports in the local profile record the project, thread, time and commit. A run attaches to review only when it starts and ends on the same clean game commit. Older reports without this information need a rerun. Branch and publication reviews show the latest attempt for each scenario and device or player count, including failures and incomplete runs. Missing evidence is a warning. Opening a screenshot or a film checks its owner, round and SHA-256 digest.

### Publisher

- **Credentials.** One local Open Cloud key per project covers both places. Grant `universe:publish` to a user-owned key for the relevant experiences as described in [Roblox’s guide](https://create.roblox.com/docs/cloud/guides/usage-place-publishing). After a successful upload, Electron encrypts the supplied key with `safeStorage`. A blank field reuses it. The desktop passes it to the server only over the private parent process channel. It stays out of project files, SQLite, logs and agent prompts.
- **Request.** An agent can call `publish_request` for staging only. The user can open **Publish** in a thread. Each review compares the selected commit with the last publication to that destination or the initial commit for a first upload.
- **Staging.** The desktop shows the target, universe, place and commit in a native dialog. On **Accept**, the server verifies the request, builds the reviewed commit in isolation and stores the binary in the profile. It verifies the place belongs to the selected universe, uploads the binary and polls the Assets API for the published revision.
- **Live.** Open the originating thread and choose **Promote to live**. Only the latest successful staging build is eligible, once. A second native **Accept** authorizes the live upload. The server checks the recorded SHA-256 and uploads those same bytes. It discards the old binary after promotion or replacement. A missing or altered file or a staging record from before M3 requires a new staging upload. Each destination is fixed by its first successful upload. The two places must differ.
- **Retry.** A failed build or a rejected key leaves the review open for another human decision. An uncertain upload expires the review. Check the destination’s version history before requesting a fresh review.
- **Record.** The project history names the destination, commit, version, approver and time. Each live row links to its staging row. The thread header shows the latest project publication.

For the local release check, run `vp test run src/publishing --maxWorkers=2` in `apps/server` with `ROFOUNDRY_TEST_TOOLCHAIN=1`. The test compiles a fresh starter, simulates two approvals across a service restart and verifies identical uploads and recorded revisions using mocked Roblox responses. Real staging and live acceptance still require a human to approve both uploads and verify the resulting places.

## Stack

The hub is built on [Effect](https://effect.website) 4, in one pnpm monorepo. [t3code](https://github.com/pingdotgg/t3code) is an Electron app built the same way, and it is our reference. Look at how it solves a problem before you invent a pattern.

| Part            | Choice                                                                                    |
| --------------- | ----------------------------------------------------------------------------------------- |
| Toolchain       | Vite+ (`vp`): Vite, Vitest, Oxlint, Oxfmt and tsdown behind one command                   |
| Package manager | pnpm                                                                                      |
| Node            | The Node inside Electron, and the same version for the tooling, the tests and the scripts |
| Shell           | Electron                                                                                  |
| Language        | TypeScript 7, checked by `@effect/tsgo`                                                   |
| Core            | Effect: services and layers, schemas, typed errors, config                                |
| UI              | React, Tailwind CSS, and Effect atoms for state                                           |
| Storage         | SQLite through `node:sqlite`, with Drizzle ORM on the Effect SQL client                   |
| Agents          | The Claude Agent SDK and the Codex CLI app-server                                         |
| Chat            | [Thread rendering](#thread-rendering) with Pierre Words, HAST to React and sandboxed HTML |
| Diagrams        | [Pele](https://github.com/obsidianmd/pele), KaTeX and DOMPurify                           |
| Code views      | [Pierre](https://github.com/pierrecomputer/pierre): highlights, diffs and trees           |
| Dictation       | Parakeet Unified English 0.6B through transcribe.cpp 0.6.0 and koffi 3.5.0                |

Pin each dependency in the `pnpm-workspace.yaml` catalog when its first use lands. Rofoundry uses [T3 Code’s Words build](https://github.com/pingdotgg/t3code/blob/b053e816960bdec6f23bb7ab85c34ee13cd68b10/apps/web/package.json) (`0.2.2-t3.4-7c04b7f1`) for its `texDelimiters` option. The catalog pins the source commit and the lockfile records the archive checksum.

Three versions are held back on purpose:

- **Node 24.23.0.** Electron 45.7.0 embeds Node 24.23.0, which also runs the local server under `ELECTRON_RUN_AS_NODE`. Tooling and tests use the same version from `.node-version`. Change Electron, `.node-version`, and `engines.node` together. `vp run smoke` checks the match.
- **Vite+ 1.9.0.** `@effect/tsgo` 0.76.2 refuses the TypeScript build inside Vite+ 1.10.0.
- **Drizzle ORM 1.0.0-rc.6.** It is a release candidate. No stable release has the Effect 4 driver for SQLite yet.

### Repository layout

The [architecture table](#architecture) lists the current workspaces. Keep the product services in `apps/server`.

## Where we go further

[Vibestarter](vibestarter.md) is the bar: everything it does for one person making a game, Rofoundry does too. These are the places where we aim higher. The Rofoundry column is a target, with the milestone that brings it.

| Area                 | Vibestarter 4.6.0                                                                                                                  | Rofoundry                                                                                                                                                              |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agents on one game   | One agent drives a place at a time, and the others wait in line. More agents do not speed up one game.                             | Each thread has its own worktree, place, and Studio (M1).                                                                                                              |
| Where agents run     | In an Ubuntu VM that reserves a little under half of the RAM, never less than 3 GB. It conflicts with VMware, VBS and anti-cheats. | On the host. A sandbox is an option later.                                                                                                                             |
| Sync                 | One-way. The map, terrain and lighting are not synced, and Studio edits to scripts are overwritten.                                | Upstream Rojo syncs the build to Studio (M0). The server stages supported map edits for review before applying them (M1). Terrain remains open.                        |
| Playtest verdict     | A PASS needs the console read and the latest build.                                                                                | A PASS needs four facts with evidence: the hash of each script, console markers, every step finished, every expected result true. INCONCLUSIVE has named reasons (M2). |
| Multi-player tests   | 1 or 2 players, and no screenshots.                                                                                                | Two players in one server with a capture per client (M4).                                                                                                              |
| Previews             | UI, animation and effect previews in the app, which the docs call approximate.                                                     | Interactive Vide stories with comments on individual instances. Studio captures remain the reference.                                                                  |
| Permissions          | No approval per tool.                                                                                                              | Each tool call that needs approval shows in the hub (M1).                                                                                                              |
| Versions             | Agent CLIs are not pinned.                                                                                                         | Pin and check the tools as they enter the product (M0 onward).                                                                                                         |
| Memory               | A notes folder inside the game.                                                                                                    | A memory per project that both agents read and write, kept outside the repo and editable in the hub (M1).                                                              |
| Usage                | AI quota is hidden.                                                                                                                | Cost and tokens per thread, where the agent reports them (M1).                                                                                                         |
| Projects             | 8 open at most.                                                                                                                    | No fixed limit.                                                                                                                                                        |
| Merging agents' work | One machine per environment, and an idle agent resolves merge conflicts.                                                           | Every thread's branch is reviewed with its verdicts before it merges (M3).                                                                                             |

### To match

After M3, Rofoundry catches up with the rest of Vibestarter, in this order:

1. **Studio depth (M4).** Audits of the map, rigs, assets, UI and performance. Device profiles. Multi-player tests. Filming. Freeze detection within 20 s. Pause and resume of every thread.
2. **Assets (M5).** An asset library per project with revisions and provenance, image and icon generation, sound and music, 3D through Blender, an Accept before anything uploads, and a game map.
3. **Go live (M6).** The game page (title, description, thumbnails, icon), thumbnail generation, a release history with rollback, server restarts, a maintenance fix, scheduled releases, and several places per game.
4. **After launch (M7).** Analytics with an event plan, and community tools such as a Discord setup and a wiki.
5. **Comfort.** Notifications for questions only and a docs tool for agents. [Voice dictation](#desktop-workspace) is done.

## Roadmap

Each milestone ends with a check on the laptop. The scaffold is the first part of M0. Its smoke test checks the rendered empty project list, diagnostics, and child process shutdown.

| Milestone         | Scope                                                                                                                                                                                                                                                   | Done when                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0 The loop       | Game template, pinned toolchain, one Claude Code thread and its worktree, one managed Studio session, upstream Rojo, the separate companion plugin, the MCP gateway with a thread credential and `build` and `studio_*`, and staging publish on Accept. | Create a game in an empty hub. An agent edits the game and proves that the edit reached its Studio. Forge and the companion each report ready through their own signal. The companion reads the edit. The human accepts publication to a staging place.                                                                                                                                  |
| M1 Many agents    | Codex, parallel worktrees and Studios, approvals, cost, project memory, and staged Studio map edits.                                                                                                                                                    | Two threads on one game each change and query their own Studio while both run. Reject cross-session calls and keep an unrelated Studio open. Recheck captures with both sessions active. A part added in Studio appears in its owner's worktree after review. A conflicting map edit leaves the files intact and reports the conflict. A Studio script edit leaves worktree code intact. |
| M2 Playtest proof | `playtest` with the full verdict and scenarios in the template.                                                                                                                                                                                         | The historical acceptance cases return the expected PASS, FAIL, and named INCONCLUSIVE outcomes, including the stale-place case. A PASS report has evidence for all four required facts.                                                                                                                                                                                                 |
| M3 Ship well      | Staging then live, branch review with diffs, verdicts and screenshots, publish records, the skills pack, and template extras.                                                                                                                           | A new game reaches the live place after two Accepts. The publish record names the commit and the version that Roblox returns.                                                                                                                                                                                                                                                            |
| M4 Studio depth   | Audits, device profiles, multi-player tests, filming, freeze detection, pause and resume.                                                                                                                                                               | Pass the [M4 acceptance checks](#m4-acceptance-checks) on the Windows laptop.                                                                                                                                                                                                                                                                                                            |
| M5 Assets         | Asset library, image, icon, sound, and music generation, 3D, and the game map.                                                                                                                                                                          | Passed the [M5 acceptance checks](#m5-acceptance-checks).                                                                                                                                                                                                                                                                                                                                |
| M6 Go live        | Game page, thumbnails, release history and rollback, restarts, scheduled releases, and several places.                                                                                                                                                  | Define the checks when M6 starts.                                                                                                                                                                                                                                                                                                                                                        |
| M7 After launch   | Analytics and community tools.                                                                                                                                                                                                                          | Define the checks when M7 starts.                                                                                                                                                                                                                                                                                                                                                        |

Offline checks, macOS, and an agent sandbox are later work.

### M1 acceptance on Windows

In the [live agent run](https://github.com/Trio-Forge-Studio/rofoundry/pull/46), Claude Code and Codex resumed Bramble Bay threads after a server restart. Both edited and built in parallel. Each Studio returned the source hash of its own compiled module. The hub rejected approval responses from the other thread.

On 12 December 2026, [the three-Studio check](../benchmarks/bramble-bay/README.md#check-m1-with-three-studios) passed with `pnpm run benchmark:m1 --confirm-low-memory`. This check applies the edits directly. The report recorded `studioMode: "parallel"` and `verifiedMapReview: true`. The Codex viewport showed the pier and Pippin. The Claude viewport showed the egg in the nest.

The hub rejected the other thread's attempt to apply the review. Only the owning worktree received the reviewed block. A conflicting file and its pending review survived. A Studio script edit left the source and compiled files unchanged.

After both Bramble Bay Studios exited, a third Studio in a separate profile returned its original marker and captured its viewport. The probe then closed that Studio. All three processes exited.

### M5 acceptance checks

| Area          | Check                                                                                                                                                                                                                                                | Evidence                                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Project views | In Assets, create two local thumbnails, keep one, save it and accept v1. Revise it and restart. Only v2 is current and needs fresh acceptance. Map shows the starter features. My Game shows one saved asset. Return to Threads and reuse the draft. | `vp run smoke:project`                               |
| Library       | Isolate projects, keep prior files and reference chains, record prompts, generator, model, seed, digest and author, reject stale writes and detect changed files. Only saved results persist in the catalog.                                         | Server library and agent tool tests                  |
| Generators    | Decode local PNG files and validate ElevenLabs MP3 responses. Check variation and reference handling. Generate FBX with Blender 5.3.0 and inspect the preview. Exercise OpenAI and ElevenLabs requests with fixture responses.                       | Asset tests with `ROFOUNDRY_TEST_BLENDER=1`          |
| Approval      | Agents can propose assets. Require acceptance of the current revision, then native confirmation of the exact digest and Roblox creator. Reject stale or duplicate requests. Save the returned ID.                                                    | Desktop and server tests with a simulated Roblox API |
| Game map      | Show the game, groups, and features in a graph for the project or a verified thread. Search, zoom, and follow a link. Flag incomplete scans and missing links.                                                                                       | Starter scan, map tests and project smoke            |

Asset files live in the hub profile under `projects/<projectId>/assets`. The catalog is shared across worktrees. A new generation session reclaims unkept samples while retaining sources of saved revisions. The board and its shortlist are session state. Uploading creates an inventory asset. Applying thumbnails to the game page belongs to M6.

Blender 5.3.0 exports an FBX and renders a PNG preview for both 3D generators. **Blender presets** selects a crate, pine, mushroom, crystal, barrel, or boulder from the prompt. With a model selected, the hub sends the prompt and seed to a tool-free Claude or Codex call. In WSL2 the call runs in Linux. Only the preset or script job crosses to Windows.

The server accepts one script up to 64 KiB. Blender checks the Python syntax tree and limits imports, builtins, and operators before execution. These checks do not sandbox generated code. Both generators must produce visible meshes with [at most 20,000 triangles per mesh](https://create.roblox.com/docs/art/modeling/specifications) after modifiers. Both use the same grounding, export, lighting, and preview steps. A script error allows one repair by the same model. Each model call has 180 seconds and each render has 45 seconds. Revisions record the Blender version and the provider and model that wrote the script.

For images, icons and thumbnails the creator chooses a local preset, the signed-in ChatGPT plan through Codex, or the OpenAI Images API. Preserve that choice on each revision. Verify with fixtures that a signed-out or API-key Codex session cannot submit the prompt in ChatGPT mode, and that reaching a plan limit never triggers an API request.

**Settings → Connectors** manages encrypted device defaults for OpenAI Images and ElevenLabs. **Settings → Projects** can override each provider independently. Only a missing override inherits the default. A decryption failure or provider rejection stops generation. The desktop returns only key status to the renderer. The server requests the effective key over private parent-child IPC for each API generation. Asset generation ignores provider environment variables. The encrypted Roblox key stays per project.

**Connect with ElevenLabs** runs the bundled Windows x64 CLI 1.17.1 in a fresh temporary directory. The browser approval creates a key. The CLI verifies the clipboard handoff and writes a temporary environment file. Desktop main removes the directory before saving the verified key in the selected scope. Failed or cancelled sign-in leaves the previous key in place. Sign-in requires no audio generation.

On 13 December 2026, the creator confirmed that live generation passed with the OpenAI Images API, ElevenLabs and Meshy. The creator also confirmed a successful upload to Roblox inventory. [The asset PR](https://github.com/Trio-Forge-Studio/rofoundry/pull/88) records the live ChatGPT thumbnail test.

Rerunning live checks requires credentials and explicit authorization for charges or external writes.

### M4 acceptance checks

Run `pnpm run verify:depth` for audits and device checks and `pnpm run verify:media` for [multiplayer and filming](multiplayer.md). Each builds a temporary starter, attaches Studio to the thread’s compiler and cleans up its own profile. The desktop restart check is part of `vp run smoke:project`.

| Area             | Check                                                                                                                                                                                                                                     | Coverage                                                                                                           |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Pause and resume | Stop a turn awaiting permission. Preserve partial output and the provider session, reject stale approvals and new turns, close the owned Studio and compiler, and reopen the conversation after a restart. Resume waits for a new prompt. | Server tests, desktop smoke and managed Studio                                                                     |
| Freeze detection | Surface 16 seconds of companion silence on the next two-second scan. A fresh poll restores readiness. Reject stale replies and recover by closing and reopening only the affected Studio.                                                 | Simulated silence and loopback transport. A Play-only stall while Edit still polls follows the scenario deadlines. |
| Audits           | Find unanchored and overlapping blocks, a broken joint, an unanchored asset and overlapping off-screen buttons. Return frame timing and memory from Edit.                                                                                 | Managed Studio with temporary probes                                                                               |
| Device profiles  | Replay `boot` on phone, tablet and the default viewport. Confirm preset and resolution from the Play client, retrieve three separate screenshots for one commit and restore the simulator after each run.                                 | Managed Studio                                                                                                     |
| Multiplayer      | Show two clients on the same server observing a replicated change. Attach separate console evidence and a screenshot per client. Verify memory checks, cancellation and cleanup.                                                          | Managed Studio for both players and the next solo join. Server tests for capacity and interruption.                |
| Filming          | Export a short take from the intended client. Play the MP4 locally after Studio exits.                                                                                                                                                    | Managed Studio for solo and player 2. FFmpeg decoded both takes after exit.                                        |

Use `studio_audit` with `{"kind":"map","path":["Workspace","Map"]}` to narrow a scan. The limits are 4,096 visited nodes, 256 subjects and 32 findings. Map support and coplanar checks cover unrotated block Parts. UI inspection skips rotated or unavailable layouts. Performance samples Edit-mode heartbeat intervals and Studio memory.

Use `playtest` with `{"scenario":"boot","device":"phone"}` or `"tablet"`. A requested device needs a built-in preset and a matching observation from Play. An existing user simulation is left alone. Omit `device` for the regular Studio viewport.

### Offline checks, later

These offline checks are planned for the agent gateway. The desktop already uses RUR for interactive previews.

| Tool                                                                        | What it would give                                                   | Measured or stated                                                          |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [ree](https://github.com/Anime-Vanguards/roblox-engine-emulator)            | Jest specs and server or loopback simulations of the game's own Luau | A spec run took 0.17 s, against 17 s in Studio                              |
| [rur](https://github.com/Anime-Vanguards/roblox-ui-renderer) (`rur-native`) | UI renders and visual diffs against a git ref                        | Its README states 99.99994 % of pixels within 2/255 of Studio on 44 stories |
| [ror](https://github.com/Anime-Vanguards/roblox-object-renderer)            | 3D renders, effect videos, and draw-call and triangle estimates      | Needs a GPU                                                                 |

## Commercial use

Selling the hub needs these settled first. None of them blocks personal use. [Cloud backend and paid features](cloud.md) records the pricing decisions and the backend sketch.

- **Agent sign-in.** The Agent SDK docs say: "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK. Use the API key authentication methods described in the Quickstart instead." A product for others therefore uses API keys, or gets Anthropic's approval. The Codex terms for third-party products still have to be checked. The adapter keeps the sign-in method separate so it can change.
- **Branding.** The same docs forbid naming a product "Claude Code" or imitating its look. Allowed labels include "Claude Agent".
- **Distribution.** Code signing, signed updates, crash reports with no personal data, and a privacy policy.
- **Roblox.** The terms of Open Cloud and of the Roblox platform for automated publishing.

## Open decisions

- Decide how to identify existing instances across renames and concurrent edits, and which lighting edits to support.
- Research terrain capture, storage, and conflict handling before choosing a format.
- Decide whether to add an agent sandbox after the host workflow is in use.
