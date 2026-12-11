# Vibestarter 4.6.0: what it does

Read from its public docs and site on 11 December 2026: 131 pages, for app version 4.6.0. The spec compares Hephaistos with it in [Where we go further](spec.md#where-we-go-further).

Sources: **D** is `https://docs.vibestarter.pro/en/` and **S** is `https://vibestarter.pro/en/`. Each path below goes after one of them.

## Projects and onboarding

- **Hardware check.** It checks the OS, RAM, CPU, virtualisation, disk and the VM bundle. It blocks under 6 GB RAM, 2 threads or 5 GB of disk, and warns under 16 GB, 8 threads or 20 GB. It runs before sign-in. (D`application/premiers-pas/compatibilite/`)
- **First-launch wizard, in 10 steps.** Hardware, Studio plugin install (refusing quits the app), account, sign-in, VM boot (about 1 min), Roblox link, subscription or own keys, asset-sharing consent, dictation, ready. It can be replayed. (D`application/premiers-pas/premier-lancement/`)
- **Account.**
  - There is no password: you sign in with a one-time email link through a local callback on 127.0.0.1.
  - Access is checked at each start, and the app works offline for 24 h.
  - There are 2 devices at a time, and 4 new devices in 30 days.

  (D`application/premiers-pas/connexion/`)

- **Plugin install.** The app copies `VibeStarterSync.rbxm` into Studio's Plugins folder, then checks and updates it at every launch. Studio must restart after an update. (D`application/studio/`)
- **New project.** The template downloads, then you create the experience in Studio, save it to Roblox, and link the place. You need to be online. (D`application/premiers-pas/premier-projet/`)
- **One fixed template.** It is in roblox-ts. (D`application/studio/modele-de-projet/`)
  - `services/` and `controllers/` load on their own.
  - It includes player saves, purchases granted once, notifications, an admin console (F2) and TopbarPlus.
  - It has no shop, currency, tutorial or tests.
  - Some files are locked, among them `default.project.json` and `tsconfig.json`.
- **No import of existing or Luau games.** Converting one with an agent is "slow and disappointing". (D`decouvrir/idees-recues/`)
- **Linking a place.** The app writes an identity marker into the place. Only the user links a place, never an agent. One place belongs to one project, and a project can have several places. (D`application/studio/lier-une-place/`)
- **Projects.** Up to 8 are open as tabs, and agents keep running in background tabs. (D`application/projet/power-mode/`)

## Agents

- **Agents.** Claude Code, Codex, Grok Build, Antigravity and OpenCode, plus a plain Terminal pane. It runs each vendor's official CLI, unpinned, with "Update all". (D`application/agents/`)
- **Model and sign-in.** There is no model picker; you use the agent's own `/model`. Each CLI signs in itself, and the app never sees the tokens. (D`application/agents/connecter-ton-ia/`)
- **Billing.** You bring your own AI subscription. Credits pay only for asset generation. AI quota is not shown, "to comply with the publishers' terms", and phone control was removed for the same reason. (D`application/agents/choisir-son-ia/`)
- **Spawning.**
  - "Launch <agent>", or build a team with "Launch N agents", or start a preset.
  - Panes sit in a grid, with several tabs per project.
  - The number of agents is limited by RAM, never by the plan.

  (D`application/agents/lancer-et-piloter/`)

- **Before-launch bar.** It sets the asset source (Search, Hybrid or Generate), the 3D route (Auto, Blender or Remote) and "preview before adding".
- **Presets.** A preset holds a team, a pane layout and a startup command. Presets can be pinned and queued. (D`application/agents/prereglages/`)
- **Pause and resume.** Every conversation is saved to disk and resumes after a reboot. Idle conversations are deleted after 14 days or 5 GB. (D`application/agents/pause-et-reprise/`)
- **Pane.**
  - It shows a short mission, an activity line, "Waiting for your reply" and "Done".
  - It can mention another project as read-only context, broadcast keystrokes, restart and resume, or kill the agent.
  - Desktop notifications fire only for questions.
- **Files dropped on a pane.** They are staged for 24 h. `.env` files, SSH keys and certificates are refused.
- **Permissions.** There is no per-tool approval. Agents cannot publish, cannot link places and cannot use other Studio plugins. Asset-preview bypass and server restart are user-only settings. (D`application/agents/ce-qu-ils-savent-faire/`)
- **MCP gateway.** It serves the tools to all five agents. "My MCP servers" adds your own, as a URL or as a command run in the VM. OAuth servers are not supported.
- **Voice dictation.** Hold Ctrl+Space. It runs locally on the CPU (486 MB model, AVX2), in 25 languages. (D`application/reglages/dictee-vocale/`)

## Memory, instructions, skills

- **Instruction files.** There is one per agent family. They are rewritten at each open from the server and kept out of git.
- **Skills.** There are 20, updated with the app:
  - Design: `roblox-game-design`, `-game-balance`, `-monetization`.
  - Build: `-backend`, `-ui`, `-mapping`, `-multiplace`.
  - Visuals and motion: `-assets`, `-icon`, `-asset-reuse`, `-model-parts`, `-motion`, `-object-motion`, `-vfx`, `-vfx-sprite`, `-cinematic`, `-film`.
  - Release: `-release`, `-promotion`, plus `merge-resolver`.
  - A 21st, `roblox-analytics`, comes with Analytics.
- **Memory.** "Remember that…" writes a note in `user-notes/`, shown in a Notes panel. Agents also put design docs and reports there.
- **Docs tool.** Agents can search the Vibestarter docs.
- **Game map.** A local picture of the game's systems, with no AI, built from tags that agents write in the code. It refreshes on each compile. (D`application/projet/carte/`)

## Studio

- **VibeStarter Sync.** "A modified version of Rojo (MPL 2.0)" that pushes code and carries the agent tools. The tools are downloaded from their server separately. The official Rojo plugin must be disabled. (S`licenses`, D`application/studio/`)
- **Sync.**
  - Sync is continuous and needs no button.
  - Nothing goes out until the code compiles ("Sync on hold").
  - Sync is one-way: Studio edits to synced scripts are overwritten, with a Restore safety net.
  - Map, terrain and lighting are not synced.
  - Assets are referenced by Roblox id.

  (D`application/studio/synchronisation/`)

- **Tool families.** Only the families are named, not the tools. (D`application/studio/agents-dans-studio/`)
  - Read: tree, properties, both consoles, selection.
  - Act: run Luau; insert a model, image, sound or asset by id.
  - Test: start and stop; keys, clicks and typing; move a character; mobile profile; performance; replay a scenario.
  - Capture: screenshots and contact sheets.
  - Film: takes of 30 s at most, edited into an MP4.
  - Audit: map, rig, asset, UI layout, inventory.
  - Other: Blender modelling and renders; asset bank and generation; present work for you to Accept.
- **Playtests.** You ask the agent. It plays a scenario, reads both consoles, takes screenshots and gives PASS, FAIL or INCONCLUSIVE. (D`application/agents/playtest/`)
  - A PASS needs the console read and the latest build.
  - Scenarios have 1 to 32 steps of 8 kinds, in `.vibestarter/tests/`.
  - A test stops at the end of the turn, or after 3 min with no activity in Studio.
  - Tests never run on the live game.
- **Multi-player.** 1 or 2 players, each in their own Studio window, after a confirmation. There are no screenshots in multi-player tests. 3 to 8 players were removed in 4.1.0.
- **Devices.** A test can be replayed on 1 to 3 simulated phones, with one verdict each.
- **Queue per place.** One agent drives a place at a time ("Waiting for a place", "In line · 2"), and its turn ends when its reply ends. Since 4.5.0, different places run in parallel. Adding agents does not speed up one place. (D`decouvrir/idees-recues/`)
- **Freeze detection.** "Studio is not responding" reaches the agent in about 20 s instead of 2 min. After an infinite loop, Studio must restart. (D`nouveautes/app-4-6-0/`)
- **Memory safeguard.**
  - Agents show "Paused — resumes automatically" or "Queued — starts automatically" when the host runs short of RAM.
  - Each agent has a memory share, and "Out of memory (… GB)" suggests a restart.
  - The compiler has its own ceiling.
- **Several worlds.** One codebase serves every linked place. (D`application/studio/plusieurs-mondes/`)
- **Roblox account link (OAuth).** It covers assets, the game page, passes and products, analytics, ads and scheduled releases. An optional local Open Cloud key is kept in the OS keychain. (D`application/studio/compte-roblox/`)

## Assets

- **A shared bank.** It holds about 195,000 icons, models, music and sound effects, with no animations. Search works by meaning or by similarity, and reuse is free. Sharing is on by default. (D`application/assets/`)
- **Assets tab.** Kinds: thumbnails, icons, images, 3D, sounds, interfaces, animations and effects. Each asset goes from Draft to Validated to On Roblox, keeps its revisions, and records its provenance (who, tool, model, prompt).
- **Create page.** Thumbnails, icons, images, 3D, sound effects, music, image to 3D, model to 2D, overlays.
  - Slash commands: `/retouch`, `/variants`, `/magic` and others.
  - An image graph shows each image's history, and "Keep" moves an image to the kept column.
- **Magic mode.** It reads the game, finds its niche and makes 4 to 20 thumbnails.
- **Icon sets.** Backgrounds are removed and an outline is added. Every variant comes from one approved base.
- **3D models.** (D`application/assets/modeles-3d/`)
  - Routes: the bank; local Blender using your AI quota; remote generation (Tripo, credits or a Meshy key); or plain parts.
  - At most 20k triangles.
  - Rigs come with Motor6D joints.
  - Models can be split for 80 credits.
- **Audio.** Sound effects and music with lyrics, on credits or an ElevenLabs key. The agent reads an analysis sheet instead of listening. There is no speech.
- **Live previews without Studio.** UI on 14 devices, R6 and R15 animations, mechanics played with the keyboard, and effects that are "simulated". The docs call these previews approximate. (D`application/agents/apercus/`)
- **Accept gate.** Nothing generated reaches Roblox without Accept. "Redo" takes a note and up to 4 images. (D`application/assets/valider/`)

## Checks

- **Compile gate.** The code must compile before a sync, a release or a merge.
- **Audits on request.** (D`application/agents/playtest/`)
  - Map: unanchored or floating parts, and overlapping faces.
  - Rig: joints and motors.
  - Asset: size, anchor and pose.
  - UI: off-screen elements, overflow and overlap.
  - Performance: average, median and worst frame, and memory.
- **Go-live place check.** It compares Studio scripts with the files, and flags assets of unknown origin and jumps in instance count. Its risk labels include "runs text as code" and "calls the Internet". (D`application/studio/preparation/`)

## Publishing and live ops

- **Publishing.** You publish yourself in Studio, and "No agent publishes your game". (D`application/studio/publier/`)
- **Go live panel.**
  - It shows a graph of places, public or private state, players and the version online.
  - It keeps a history with "Roll back".
  - Releases are recorded through Open Cloud polling every 5 min, or by hand.
- **Restart servers.** Available for 30 min after a publish, with up to 60 min of notice to players.
- **Maintenance.** Brings the live code back into Studio, then publishes the fix.
- **Restore.** The last 50 code versions can be restored.
- **Preparation, their staging.** A second experience mirrors each place. "Go live" publishes the last Preparation version to up to 10 places. (D`application/studio/preparation/`)
- **Scheduled release.**
  - A teaser or countdown runs on the game page, with 1 to 6 steps.
  - The release can publish and restart the servers, then revert after 1 to 60 days.
  - It runs on their server even when the app is closed.
- **Game page.** Title, description, up to 10 thumbnails, the icon, home thumbnail tests and ads, each behind a Confirm card. (D`services/`)
- **Analytics, paid by the month.** (D`services/analytics/`)
  - Plans run from €39 to €799 a month, by CCU.
  - It shows DAU, CCU, D1/D7/D30, ARPPU, funnels and Roblox benchmarks.
  - Data arrives in under 1 min and is hosted in France.
  - An event plan tracks each event from planned to conforming.
- **Discord bot.** An agent sets up the channels, roles, AutoMod and tickets.
- **Wiki.** Written by an agent at `<name>.wiki-vibe.com`.
- **Trailer.** The agent films a 30 s trailer.

## Team, cloud, VM

- **Cloud backup.** Code only, 50 MiB per project. A move to another machine brings the code and history back.
- **Local archives.** Daily, including media.
- **Team.** Owner and Editor roles, with one licence each. Merge conflicts are resolved by an idle agent, and a merge that does not compile is rejected.
- **Studio mode, for hired developers.** A developer proposes work, the admin's agent reviews it, and the admin accepts. Credits come from a shared pool.
- **VM.** QEMU with Ubuntu: WHPX on Windows, Hypervisor.framework on macOS.
  - The agents and the compiler run in it, and Studio never does.
  - It reserves a little under half of the RAM, and never less than 3 GB.
  - It conflicts with VMware, VirtualBox, VBS and anti-cheats such as Vanguard and EAC.

  (S`licenses`, D`decouvrir/glossaire/`)

## Price, platforms, limits

- **Prices.**
  - Solo is €147 once, and Duo is €220.
  - Plus is €29 a month and Pro is €59 a month, both for asset credits.
  - Studio mode costs €147 plus seats.
- **Platforms.** Windows 10 and 11 on x64, and macOS 15 or later on Apple Silicon. Linux is not planned.
- **Requirements.** 6 GB RAM minimum and 16 GB recommended, an always-on internet connection, and Studio.
- **Stated limits.**
  - One-way sync.
  - One agent per place.
  - 2 players in a test.
  - 8 projects.
  - 2 devices.
  - No import.
  - No quota display.
  - Approximate previews.
  - Agents cannot use your other plugins.
