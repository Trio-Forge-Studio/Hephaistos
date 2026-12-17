# Rofoundry

Rofoundry is a Windows desktop hub for building Roblox games with coding agents. Open each game in a tab. Claude Code and Codex can work on the same game in parallel. Each thread has its own Git worktree and opens its own Studio on demand.

You can review tool requests and Studio map additions, track usage per thread and share project memory between agents. Review each commit before publishing to staging or live.

Hold Right Alt in a composer to dictate a message. Transcription runs on your computer after a one-time model download on the **Voice** page in **Settings**. Words you add to the dictionary on that page correct the spelling of the inserted text, not of the live preview. Turn on **Clean up transcripts** there to have a model fix punctuation, filler words and corrections before the text is inserted. Cleanup is off by default and sends text, never audio. The same page sets the style and position of the recording indicator.

## Install on Windows x64

Download the [latest installer](https://download.rofoundry.com/win/Rofoundry-Setup-x64.exe). The installer and app are unsigned, so Windows may show an unknown publisher warning. Setup installs Rofoundry for your Windows account.

Install Git for project work. Install Roblox Studio and sign in before opening a managed session. Uninstalling Rofoundry keeps your projects and the profile in `%APPDATA%\Rofoundry`.

Open **Settings → Providers**, install the provider you want and sign in. Rofoundry can reuse a matching local installation of Claude Code or Codex. Otherwise it downloads its own copy on first use and leaves your command-line tools alone. Checking provider status downloads neither CLI.

The first story preview and the first dictation setup also need internet access. Rofoundry verifies each tool download and caches it in `%APPDATA%\Rofoundry\toolchain`. Updates reuse the cache while the pinned files match. If a download fails, reconnect and retry the same action.

If your version has no update controls in **Settings > About**, run the latest installer once under the same Windows account. Leave your existing installation in place.

Rofoundry checks `download.rofoundry.com` for updates at startup and every four hours. Updates download in the background and install when you quit. Open **Settings > About** to check manually or retry a failed download.

Select **Restart to update** in the title bar even while agents are working. Finish any staging uploads first. By default, eligible threads continue when Rofoundry reopens. Turns waiting for approval or without a confirmed provider session won't resume. You can turn off **Continue threads after restart** in **Settings > Providers**.

These personal builds are unsigned. The updater verifies the download against the checksum in the update metadata and trusts whoever can write to the downloads bucket.

## Preview a Vide story

Rofoundry downloads [RUR 0.20.0](https://github.com/Anime-Vanguards/roblox-ui-renderer/tree/v0.20.0) when the story gallery first needs a thumbnail or you open a preview. Install Roblox Studio for its local fonts.

1. Open **Assets → UI**, choose a thread's worktree and open a story. New games include a [UI Labs counter](packages/game-template/template/tests/hud.story.luau).
2. Click **Add**, turn on **Double** and click again. The count goes from 1 to 3. Changing device restarts the story.
3. Choose **Comment** and click a component. Use **Element** to select an overlapping instance. Write a note and choose **Pin comment** to mark another component.
4. Choose **Add to draft** to append the comments to that thread. Review the draft before sending.
5. After an edit, reopen the preview and choose **Rebuild**.

Stories can be `.story.luau` or `.story.lua` files. The starter also supports `.story.ts` and `.story.tsx` modules under `src`. Use a UI Labs Vide table or a function that mounts the story on its target. The preview supports boolean, number and string controls.

RUR runs the story locally and draws it with WebGL2. Temporary bundles include project code and local fonts. Keep them private. With the [WSL2 engine](#run-agents-in-wsl2), the Linux build of RUR 0.20.0 prepares the bundle and reads Studio's fonts from the Windows drive mount. Comments identify rendered instances, which can share a source component. Verify the final result in Studio.

After `vp run build`, run `vp run smoke:project --wsl=Debian --stories=dark` or use `--stories=light`. The check requires the gallery thumbnail, so [install the Vulkan driver](#run-agents-in-wsl2) in the distribution first. It then opens the starter story, clicks its counter and adds two comments to the thread draft. Omit `--wsl=Debian` to run the same check on Windows.

<details>
<summary>Maintainers only · Rebuild the story renderer</summary>

Normal builds and development use the prebuilt Windows x64 archive. To refresh it, install Rust 1.99.1, activate Emscripten 6.0.10 and set `EMSDK` to the SDK directory. From the repository root, run

```sh
rokit add --global Anime-Vanguards/roblox-ui-renderer@0.20.0 rur-native
rustup target add wasm32-unknown-emscripten
vp run prebuild:stories
```

Commit the regenerated archive and make it available in the public repository. Update the commit URL and SHA-256 in [the installer manifest generator](apps/desktop/scripts/runtime.ts) to match that archive, then run

```sh
vp run installer
vp run smoke:project --packaged --stories=dark
```

The prebuild pins the RUR checkout, adds Rojo support and UI Labs controls to the web build, and replaces Emscripten's dynamic time-zone lookup with a direct call. It packages the renderer, tools, data and notices. Never add a generated story bundle or Studio fonts to the archive.

</details>

## Run agents in WSL2

Windows is the default. To run agents, Git and game builds in a Linux filesystem, open **Settings > Environment** and choose a trusted WSL2 distribution. Studio and the desktop stay on Windows. The Linux server can receive credentials for operations you request, so choose a distribution you control.

1. If needed, run `wsl --install -d Debian` in Windows and finish creating a regular Linux user. Use an x64 distribution with WSL localhost forwarding enabled.
2. In Debian 13, run `sudo apt update` and `sudo apt install git curl ca-certificates tar xz-utils unzip openssl`.
3. Stop active agents, close managed Studio sessions and choose **Use Debian**. The first launch downloads verified Linux tools. **Settings > Providers** shows how to sign in with each Linux CLI.
4. Create games under `~/Rofoundry`. Windows mounts such as `/mnt/d` can miss file changes. Each environment keeps separate projects, threads and sign-ins. Select **Use Windows** to reopen your Windows projects.

Rofoundry remembers the selection. If Linux startup fails, it reopens Windows and shows the reason. Fix the issue and select the distribution again. The Linux data and tools remain under `~/.local/share/rofoundry`. Each Linux start removes tool folders there that no profile has used for a day. For Play films, install FFmpeg and ffprobe 9.0.1 on the Linux PATH. For story thumbnails in **Assets → UI**, run `sudo apt install mesa-vulkan-drivers`. The first thumbnail compiles shaders for about half a minute. A story opens without the driver.

## Run from source

Install Git and [Vite+](https://viteplus.dev) on Windows x64. Run these commands from the repository root.

```sh
vp install
vp run dev
```

Sign in to Claude Code or Codex for agent turns. The hub provisions the pinned game tools on first use.

In **Threads**, click **New thread** to add a panel. Drag a header onto another panel to swap them, or drop it at an edge to split that panel. Drag a divider to resize. Double-click a header to focus one thread. Press Escape to restore the layout.

Rofoundry saves your layout and unsent messages on this device. After a restart, open **Thread history** to retrieve a hidden draft. Restoring a draft never sends it.

Ask an agent to start an independent thread, delegate a task to a subagent, or message another thread in the same game. For example, try "Launch a Codex thread to plan the lobby. Delegate a review of the spawn rules to Claude and ask it to send its findings to the lobby thread." Each agent gets a separate worktree. Open **Thread history** to find threads that need approval. Open a subagent and click **Subagent of** to return to its parent.

When a subagent finishes, its result automatically starts a new turn in the parent thread. If the parent is busy, the result waits in its queue. **Stop** on the parent prevents outstanding subagents from waking it again.

| Shortcut                  | Action                  |
| ------------------------- | ----------------------- |
| Ctrl+N                    | Create a game           |
| Ctrl+P                    | Find a project          |
| Ctrl+Tab / Ctrl+Shift+Tab | Switch project tabs     |
| Ctrl+W                    | Close a tab             |
| Ctrl+,                    | Show system diagnostics |

## Work with Studio

- **Pause thread** stops the current turn and closes that thread’s Studio and compiler. Save unsynced Studio edits first. The conversation, worktree and paused state survive a restart. **Resume** lets you send the next message. An interrupted action stays stopped.
- If Studio stops responding, the thread warns you and keeps the session available to close. To restart it, choose **Close Studio**, then **Open Studio**.
- Ask the agent to audit a map, rig, asset or UI, or to sample Edit-mode performance. To check a layout in Play, ask it to run the same scenario on the default viewport, a phone and a tablet. Branch and publication reviews keep each profile’s results separate.

- Ask for the starter’s `duo` scenario to test two clients in one server. It checks a shared change and separate counters, with a console and a screenshot for each player.
- Ask for `film` to record a three-second camera move. Install FFmpeg and ffprobe 9.0.1 on PATH for recording. Open the review for the tested commit to play or download a silent MP4. [Multiplayer and filming](docs/multiplayer.md) covers scenario settings and limits.

Run `pnpm run verify:depth` for the audits, viewport checks and pause cleanup. Run `pnpm run verify:media` for recording, two-player Play and a return to solo Play. Both use a disposable, managed Studio. See the [M4 acceptance checks](docs/spec.md#m4-acceptance-checks).

## Make and review assets

Open **Assets → Create asset**. Choose a type and generator, describe the result and select **Generate**. Compare variations in the filmstrip or grid. **Keep** shortlists a result for this session. **Save to catalog** stores the selected files in the project's local library. Use **Revise** to make a new version while retaining previous files and their prompts.

| Output                 | Local generation                                                              | Online provider                             |
| ---------------------- | ----------------------------------------------------------------------------- | ------------------------------------------- |
| Thumbnail, icon, image | Illustrated PNG presets with seeded colors and composition                    | ChatGPT plan through Codex or OpenAI Images |
| Sound, music           | —                                                                             | ElevenLabs                                  |
| 3D                     | Blender presets for crates, pines, mushrooms, crystals, barrels, and boulders | A Claude or Codex model writes the script   |

For **3D**, install Blender 5.3.0 on Windows and add `blender` to PATH. Both engines use Windows Blender to export an FBX and render a PNG preview. With no model selected, **Blender presets** works offline for free. For other objects, select a model in the 3D model picker and describe the shape and materials. The provider receives your prompt and writes a Python script. If validation or execution fails, the hub asks the same model for one correction. Both calls count toward your plan.

The picker also sets **Settings → Providers → 3D model**. Threads can override it with the `model` argument to `asset_generate`. Choose **Blender presets** to restore offline presets for threads that omit the argument.

**Blender runs generated Python on your computer.** The hub checks the script size, imports, and attributes, restricts builtins and Blender operations, and stops long renders. These checks provide defense in depth. They do not sandbox Python or prevent all file access, network access, or resource exhaustion.

For **GPT Image · ChatGPT plan**, sign in to Codex with ChatGPT under **Settings → Providers → Codex**. This uses the local Codex account and its plan limits. If access fails or a limit is reached, generation stops. The hub never switches to API billing. Codex chooses the image resolution. The hub crops the center to 16:9 for thumbnails or square for icons and images when needed.

For **GPT Image · API key** or ElevenLabs, open **Settings → Connectors** and save a default for each provider you use. In **Settings → Projects**, select a project and choose **Override** under **Asset API keys** to use a different key for that provider. Remove the override to resume using the default. The creator shows which key will be used. Online generators receive the prompt and any selected reference. API providers can charge per result.

For ElevenLabs, choose **Connect with ElevenLabs → Continue in browser** in either location. Keep Settings open and approve a new key in the browser. The [ElevenLabs CLI](https://elevenlabs.io/docs/eleven-api/quickstart) uses the clipboard and a temporary file during sign-in. Rofoundry removes the file and encrypts the verified key in the selected profile. Manual key entry remains available. Removing a key from Rofoundry leaves it active in ElevenLabs.

The hub encrypts these keys on this device. Changes take effect on the next request. If you previously used environment variables for asset generation, enter the keys in Settings once. The hub no longer reads or imports those variables for generation.

Agents can list revisions and propose assets for human review. Start a new Codex thread if an older session does not list the asset tools.

**Accept** approves just the current revision locally. **Upload to Roblox** uses the same encrypted project key as publishing. Grant that key Assets Read and Write for the intended creator. Confirm the user or group, file and version in the desktop dialog. The hub accepts PNG, MP3 and FBX up to 20 MB for upload. GLB results are available for download. If an upload cannot be confirmed, check Creator Dashboard before trying again. Uploading an image leaves the game page unchanged.

Open **Map** to explore the game's features in the project or a thread. Each colored branch groups related features. Select a feature to see what players can do, what it uses, and which other features use it. Turn on **Connections** to show all links between features.

Search for a feature and press Enter to jump to it. Drag the background to pan, drag a node to move it, and scroll to zoom. **Fit map** restores the original layout.

**My Game** shows releases, review evidence, and the number of saved assets.

## Review and publish a game

1. Commit the changes in the thread. Run the relevant Play scenarios on that clean commit. Open **Review branch** to inspect the diff, verdicts and screenshots. **Approve and merge** fast-forwards the branch checked out in the local project. If the branches have diverged, update the thread and rerun the checks. Merging and publishing are independent decisions.
2. Set up two distinct places for staging and live. Follow [Roblox’s place publishing guide](https://create.roblox.com/docs/cloud/guides/usage-place-publishing) to create one user-owned Open Cloud key per project. Grant `universe:publish` for the experiences containing those places. Keep the key out of chat and the game folder.
3. Open **Publish → Review staging**. Enter the staging universe and place IDs and the project key. Check the commit and destination in the native dialog before choosing **Accept**. After a successful upload, the desktop encrypts the key locally. Leave the key blank to reuse it or enter a replacement for the next successful upload.
4. Test staging. In the same thread, choose **Publish → Promote to live**, enter the live IDs and check the staged version. The second native **Accept** uploads the exact staged file, even if the thread has moved on. Each destination is fixed by its first successful publication. Only the latest unpromoted staging build is eligible.
5. Check **Project publications** for the target, version, commit, approver and time. If the hub cannot confirm an upload, check the place’s version history in Roblox before trying again.

The automated release check uses a real starter build and simulated Roblox responses. Publishing a real game requires both human approvals.

[AGENTS.md](AGENTS.md) lists the build, test and smoke commands.

After `vp run build`, run `vp run smoke --wsl=Debian` to switch to Debian in Settings and check the Linux database. Run `vp run smoke:project --wsl=Debian` to create a game and worktrees in Linux and reopen the saved thread after Electron restarts. Both checks run offscreen and remove their temporary Linux profile on exit. Replace `Debian` with your distribution name.

| Document                                     | Content                                                                                                 |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [`docs/spec.md`](docs/spec.md)               | What the hub does, its architecture, the stack, the roadmap, and what selling it would need             |
| [`docs/lessons.md`](docs/lessons.md)         | What the first Hephaistos proved about Studio, ree, the compiler, the playtest verdict and the template |
| [`docs/vibestarter.md`](docs/vibestarter.md) | What Vibestarter 4.6.0 does, the bar Rofoundry must clear                                               |

## Run the public website

Run `vp install` at the repository root. Start the [marketing site](apps/web/src/routes/index.tsx) with `vp run dev:web` and open the local address it prints. It is a [TanStack Start](https://tanstack.com/start) app. Each route is a file in `apps/web/src/routes`. The site runs independently of Electron and the account service.

Run `vp run build:web` to render every page to HTML in `apps/web/dist/client`. The Worker serves only those files, so a page cannot depend on a server at request time. To test the page in headless Chromium, install the browser once and run the web smoke check.

```sh
pnpm --filter @rofoundry/web exec playwright-core install chromium --only-shell
vp run smoke:web
```

The check builds the site, follows the opening animation and tests the typing and voice demo. It turns and regenerates the 3D model demo, follows the game map from Score display to Saved progress, switches the racing interface to a phone preview and checks the license and FAQ. It saves desktop and phone screenshots in `.headless/site` with motion enabled and reduced. It fails on any console error, which is where React reports a page that hydrates differently from its prerendered HTML.

A merge to `main` that changes the site runs [Deploy website](.github/workflows/web-deploy.yml). It tests the build and publishes it to staging. When staging passes, the production job rebuilds the same commit for production, tests it, publishes `apps/web/dist/client` to the separate `rofoundry-web` Worker and verifies the homepage at [rofoundry.com](https://rofoundry.com) and [www.rofoundry.com](https://www.rofoundry.com). See [The website](docs/cloud-deploy.md#the-website).

## Build and release the installer

Run `vp install --frozen-lockfile` and `vp run installer` on Windows x64. The build writes `out/windows/Rofoundry-Setup-X.Y.Z-x64.exe` and tests that the unpacked app can start with an empty profile without fetching optional tools. Run `vp run smoke:packaged --create` to install both providers, create a project and check that the CLIs are available after restart. Add `--stories=light` or `--stories=dark` to check the renderer download too.

The [Windows release workflow](.github/workflows/release.yml) publishes from `main`. Pushing a tag starts no build. A Linux job decides whether a build is due and runs the checks and tests. A Windows job then runs the tests that need Windows, builds the installer, installs it and smoke-tests the installed app. It then uploads the tested installer, its `.blockmap` and the update feed to `download.rofoundry.com`, an R2 bucket in the production Cloudflare account, and records the version in a GitHub release that it tags itself. Installed copies read the feed there and download only the changed blocks. The same bucket serves the story renderer archive, so `--stories` in a packaged smoke run needs the bucket to be live.

- **Canary.** Every half hour the workflow builds a prerelease when `main` has new commits and the last canary is at least six hours old. Set the repository variable `PAUSE_CANARY=true` to pause the schedule. To build one now, run the workflow by hand with `channel=canary`.
- **Stable.** Run the workflow by hand with `channel=stable`. It rebuilds the commit of the newest published canary as the stable release, then commits the next patch version in [apps/desktop/package.json](apps/desktop/package.json) to `main`, so canaries resume on their own. To skip a patch, raise the version by hand.

[Windows releases](docs/spec.md#windows-releases) in the spec covers versions, the update metadata and how to pull a bad canary.

## Contributing

Rofoundry takes no outside pull requests and no outside issues. The agents that work on it follow [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

## License

Rofoundry has no license. Copyright 2026 Hezaerd. All rights reserved. The repository is public, but you have no right to use, copy, change or share the code beyond what the GitHub terms of service allow.
