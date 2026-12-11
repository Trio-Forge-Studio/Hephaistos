# Hephaistos: product spec

Status: draft of 11 December 2026. Nothing here is built yet.

## What it is

Hephaistos is a desktop hub where coding agents build a Roblox game from an empty folder to a published place. It holds the projects, the agents that work on them, the memory of each project, and the tools the agents need to check their own work and ship it.

It plays the same role as [Vibestarter](https://vibestarter.pro), and it aims to do the job much better. [Where we go further](#where-we-go-further) lists how. Two ideas carry most of it:

- **Every agent works at full speed.** Each agent has its own worktree, place and Studio, so ten agents on one game do ten things at once. Vibestarter queues agents on a place, so more agents do not speed up one game.
- **The tools decide, not the agent.** A playtest verdict comes from the tool, with evidence for every fact behind a PASS. [Lessons](lessons.md) records how the first Hephaistos did that.

## The loop

Everything in this spec serves one loop, from A to Z:

1. **Create.** Make a new game from the template, in one click.
2. **Spawn.** Start one or more agents on it, each with a task.
3. **Build.** Each agent writes code in its own worktree. Hephaistos Sync, the hub's Studio plugin, syncs that worktree into its own Studio, and the agent reads and drives that Studio through the hub's tools.
4. **Check.** The agents play the game in Studio and get a verdict.
5. **Ship.** You review and press Accept, and the hub publishes the place to Roblox.

The roadmap builds the thinnest version of the whole loop first, then makes each step deeper.

The first user is Hezaerd, on a Windows laptop. Every choice below should still allow selling it later, and [Commercial use](#commercial-use) lists what that needs.

## Principles

1. **A claim needs evidence.** "It works" means a tool gave PASS, and the report shows why. A build that compiles proves nothing about the game.
2. **One owner for Studio.** The hub is the only thing that starts, uses and stops Studio. Agents ask the hub through tools. They never start Studio themselves.
3. **Our own plugin, our own tools.** The hub talks to Studio only through its own plugin, [Hephaistos Sync](#hephaistos-sync). It uses neither Roblox's Studio MCP nor a third-party plugin, so a Studio update or a change in someone else's tool cannot break the loop without the hub's own checks catching it.
4. **A human approves what leaves the machine.** Nothing is published without an explicit Accept in the hub.
5. **Fixed versions.** Every dependency and every external tool has an exact version, and the hub checks it.
6. **Agents stay swappable.** The hub drives agents through one adapter interface. Claude Code and Codex are the first two.

## Architecture

```text
Electron app
├─ Renderer (UI)
│   Projects, agent threads, approvals, reports, settings
├─ Main process (Node)
│   ├─ Project store       projects, threads, settings, memory (SQLite and files in app data)
│   ├─ Agent runner        one adapter per agent: Claude Agent SDK, Codex SDK
│   ├─ Tool gateway        MCP over HTTP on localhost, one endpoint per project
│   ├─ Studio supervisor   rbx-forge sessions, one Studio and one sync server per thread
│   ├─ Toolchain manager   rokit, Bun, rbx-forge, roblox-ts at pinned versions
│   └─ Publisher           Open Cloud, behind an approval
├─ Hephaistos Sync         our fork of Rojo: the sync server and the Studio plugin, with the hub's tools
└─ Game projects on disk   each a git repository made from the template, one worktree per thread
```

### Projects

A project is one game. It has:

- **A folder on disk.** This is a git repository made from the template. The hub never stores its own state inside it, except for the agent instructions and skills it installs.
- **A record in the hub.** This holds the name, the folder, the Roblox universe and place ids, settings, and agent presets.
- **A memory.** See [Memory](#memory).
- **Threads.** Each thread is one agent conversation with its own git worktree, always. Agents never edit the same files, and none waits for another to finish.

The hub keeps its data in the user's app data folder: `%APPDATA%\Hephaistos` on Windows.

### Agent runner

Each agent sits behind one adapter with these operations: start a thread, send a message, stream events (text, tool calls, file edits, cost), answer a permission request, interrupt, resume, and fork.

| Agent       | Library                                     | Notes                                                                               |
| ----------- | ------------------------------------------- | ----------------------------------------------------------------------------------- |
| Claude Code | `@anthropic-ai/claude-agent-sdk`            | Runs the Claude Code binary. Loads skills, memory and MCP servers like Claude Code. |
| Codex       | Codex SDK (`@openai/codex-sdk`, to confirm) | Runs the Codex CLI.                                                                 |

- **Presets.** A preset holds the model, the effort, the permission mode, the skills and a starting prompt, such as "new feature", "fix a failing scenario" or "review".
- **Permissions.** A tool call that needs approval shows in the hub, not in a terminal.
- **Parallel threads.** Any number of threads can run, each with its own Studio when it needs one. See [Studio supervisor](#studio-supervisor).
- **Sign-in.** See [Commercial use](#commercial-use) before choosing how users sign in.

### Memory

Each project has a memory that both agents read and write. It uses the same shape as Claude Code's memory: one fact per Markdown file with front matter, plus one index file.

- **Storage.** The files live in the hub's data folder for the project, not in the game repository, so private notes never reach a public repo.
- **Reading.** The hub adds the index to each thread's instructions. The `memory` tools read a file and search the memory.
- **Writing.** Agents write through the `memory` tools. The hub shows every change, and the user can edit or delete any fact.
- **Kinds.** Decisions about the game, conventions, lessons from failed checks, and pointers to external resources.

### Tool gateway

The hub serves one MCP endpoint per project on `127.0.0.1`, with a random token per project. Both agents connect to it as a remote MCP server. Because the tools run inside the hub, the hub knows which project and thread called them and sends each call to that thread's Studio.

| Tool                | What it does                                                                         | Needs Studio |
| ------------------- | ------------------------------------------------------------------------------------ | ------------ |
| `build`             | Compiles and lints the game. Returns structured errors with file and line.           | No           |
| `studio_query`      | Reads the instance tree and properties of the edit place.                            | Yes          |
| `studio_run`        | Runs Luau in the edit place.                                                         | Yes          |
| `studio_logs`       | Reads the output of Studio.                                                          | Yes          |
| `studio_screenshot` | Captures the viewport.                                                               | Yes          |
| `playtest`          | Replays a scenario and returns PASS, FAIL or INCONCLUSIVE with reasons and evidence. | Yes          |
| `memory_*`          | Reads, searches and writes the project memory.                                       | No           |
| `publish_request`   | Asks the human to publish a build. Returns when the request is approved or refused.  | No           |

- **The verdict follows [Lessons](lessons.md#the-playtest-verdict).** The four facts behind a PASS, the named INCONCLUSIVE reasons and their precedence carry over unchanged. The port from Rust to TypeScript is a rewrite with the same acceptance cases.
- **Scenarios keep the format of [Lessons](lessons.md#the-scenario-format).** The tool owns the control flow, and the file owns the Luau reads. They live in `scenarios/` in the game repository, outside `src/`.
- **The `studio_*` tools go through Hephaistos Sync.** The hub sends each call to the plugin of the calling thread's Studio, so it can never reach another thread's Studio.

### Studio supervisor

- **One Studio per thread, with no fixed limit.** Each thread that needs Studio gets its own session on its own worktree: a place file, a Hephaistos Sync server on its own port, and an rbx-forge Studio. The hub starts a session on the first Studio call and keeps it open until the thread ends or the user closes it.
- **Studio is visible.** The hub does not hide Studio windows, so you can watch each agent work. Each window shows which project and thread it belongs to.
- **Memory is shown, not limited.** How many agents run at once depends on the machine. One Studio takes 2.1 to 2.9 GB once the NVIDIA shader cache is cleared, and two ran together on the 15 GB laptop (see [Lessons](lessons.md#memory)). The hub shows the memory of each Studio and the memory left. When too little is left, it warns before it starts another one. It never refuses one.
- **Each call reaches the right Studio.** The hub knows each Studio by the session id its plugin reports (see [Hephaistos Sync](#hephaistos-sync)). It never acts on a Studio it did not start, and it never closes one.
- **The hub starts rbx-forge outside any job object,** so a session survives as long as the hub needs it.
- **Updates are visible.** When the Roblox installer runs, the hub says so and waits. It never reports a failure of the game instead.

### Hephaistos Sync

Hephaistos Sync is our fork of [Rojo](https://github.com/rojo-rbx/rojo), started from tag `v7.7.1` and renamed. It plays the part VibeStarter Sync plays for Vibestarter, and we own all of it: the sync server, the Studio plugin, and the protocol between them. Studio's own MCP and third-party plugins play no part.

- **Server.** It is the Rojo CLI, forked. The hub starts one per session, on its own port, on the thread's worktree. The same connection carries the sync and the tool calls, so a tool call always reaches the Studio of its own worktree.
- **Plugin.** It is the Rojo plugin, forked. It applies the sync and runs the hub's Studio tools:
  - reading the instance tree and properties;
  - running Luau;
  - reading the server and client output;
  - capturing the viewport with `CaptureService`;
  - starting and stopping a playtest, and driving input.
- **Sync both ways, the whole place.** Vibestarter syncs code one way, and leaves the map, terrain and lighting out. Our goal is that the whole place lives in git: scripts, map, terrain and lighting. An edit in Studio then comes back to the worktree, so a map an agent builds is reviewed, merged and versioned like code. M1 decides the file format for the map and terrain.
- **Pairing.** When the hub builds a session's place, it adds a session record outside the synced tree, holding the session id and the server port. On load, the plugin reads that record and connects to that session only. In a place with no record, such as one you open yourself, it does nothing. This replaces the bridge and the tag of pull request #25 (see [Lessons](lessons.md#parallel-studios)).
- **One-time ids.** The hub accepts a plugin only for a session it started, and only while that Studio runs. The publisher builds from the commit, so a published place never holds a session record.
- **Install.** The hub installs the plugin at first launch and after each hub update, in Studio's local plugins folder (`%LOCALAPPDATA%\Roblox\Plugins` on Windows). The plugin reports its version when it connects. On a mismatch, the hub reinstalls it and says which open Studios need a restart.
- **Next to Rojo.** It has its own name, toolbar, settings and port range, so the stock Rojo plugin can stay installed.
- **Source.** The fork lives in this repository, in `sync/`, next to the hub. One change can then touch the hub, the server and the plugin together. We merge upstream Rojo releases on purpose, never automatically. The Rust server builds on the laptop or the VPS, never on the Mac. The hub ships the built server and plugin.
- **Checks for M0.**
  - Whether rbx-forge can start our server in place of Rojo. If not, the hub starts the server itself and uses rbx-forge only for Studio.
  - Whether Studio asks to allow the plugin's requests to `localhost`.
  - Whether a capture still fails with `rbxtemp` beside another Studio. It did once in eight with robloxstudio-mcp.

### Toolchain manager

The hub installs and checks the external tools at pinned versions, with rokit where it can.

| Tool            | Version         | Use                                                   |
| --------------- | --------------- | ----------------------------------------------------- |
| rbx-forge       | 2.4.1           | Studio sessions                                       |
| roblox-ts       | 3.0.0           | Compiler                                              |
| Bun             | pinned          | Packages and scripts                                  |
| Hephaistos Sync | same as the hub | Sync server and Studio plugin, forked from Rojo 7.7.1 |

These are the versions of 11 December 2026, and an upgrade is a deliberate change with its checks re-run.

### Skills and instructions

Each new game gets agent instructions and a skills pack.

- **`AGENTS.md` and `CLAUDE.md`** give the commands, the rules of the template and the tool list.
- **Engineering skills** come from pstack, through tristack. They cover the principles, TDD, Luau and TypeScript best practices, and verification skills.
- **Roblox skills** come from tristack: `roblox-best-practices`, `-monetization`, `-retention`, `-discovery`, `-progression`, `-niches`, `-thumbnail`, and the `roblox-principle-*` rules, among them `leave-publishing-to-the-human` and `protect-player-saves`.
- **The hub installs each skill** where each agent reads skills, at a pinned version of the pack. It updates the pack only when asked.

### Game template

The template starts from the old one (see [Lessons](lessons.md#the-game-template)): Flamework, Tether, Charm, Vide, Ripple, Janitor, rbx-log, ProfileStore behind an adapter, and oxlint with the `no-raw-text` rule. It leaves out the Jest specs and their ree runner until the offline checks come back, and it keeps the rules of the game in pure modules so that specs are easy to add then. It adds:

- `scenarios/` with a `boot` scenario that passes on a new game
- Purchases granted once and recorded in the save
- A config module for live values

### Publisher

- **Credentials.** The user creates an Open Cloud API key. The hub stores it with Electron `safeStorage` and never puts it in a project, a log or an agent prompt.
- **Request.** An agent calls `publish_request`. The hub shows the commit, the diff since the last publish, the latest verdict of each scenario, and the renders.
- **Accept.** Only a click in the hub publishes. The hub builds the place from the commit, uploads it to a staging place first, then to the live place on a second Accept.
- **Record.** Each publish records the commit, the version number Roblox returns, and who accepted.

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
| Agents          | The Claude Agent SDK, then the Codex SDK                                                  |
| Diagrams        | [Pele](https://github.com/obsidianmd/pele)                                                |
| Code views      | [Pierre](https://github.com/pierrecomputer/pierre): highlights, diffs and trees           |

Every exact version is in one place, the catalog of `pnpm-workspace.yaml`. The Claude Agent SDK, Pele and Pierre join the catalog with the first code that uses them.

Three versions are held back on purpose:

- **Node 24.23.0.** The hub has no server outside Electron, so all its code runs on the Node that Electron embeds: 24.23.0 in Electron 45.7.0. `.node-version` names the same version, so a unit test runs on the Node the app runs on. A newer Node would only run the tooling. Change the two together: `vp run smoke` fails when they differ.
- **Vite+ 1.9.0.** `@effect/tsgo` 0.76.2 refuses the TypeScript build inside Vite+ 1.10.0.
- **Drizzle ORM 1.0.0-rc.6.** It is a release candidate. No stable release has the Effect 4 driver for SQLite yet.

### Repository layout

```text
apps/
  desktop/   The hub: main process, preload and renderer in one package
sync/        Hephaistos Sync: the server and the Studio plugin (not imported yet)
```

The hub is one package with no separate server. It runs on one Windows machine, and no remote client and no other system is planned. The main process holds the services, and the renderer reaches them through a typed bridge:

- `src/shared` holds the contract: the channel names and the schema of each result.
- `src/main` answers each channel and encodes the result with its schema. It refuses a call that does not come from the hub's own window.
- `src/preload` gives the page one function per channel, and nothing else of Electron.
- `src/renderer` decodes each result with the same schema before it uses it.

## Where we go further

[Vibestarter](vibestarter.md) is the bar: everything it does for one person making a game, Hephaistos does too. These are the places where we aim higher. The Hephaistos column is a target, with the milestone that brings it.

| Area                 | Vibestarter 4.6.0                                                                                                                  | Hephaistos                                                                                                                                                             |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agents on one game   | One agent drives a place at a time, and the others wait in line. More agents do not speed up one game.                             | Each agent has its own worktree, place and Studio, so they all work at once (M1).                                                                                      |
| Where agents run     | In an Ubuntu VM that reserves a little under half of the RAM, never less than 3 GB. It conflicts with VMware, VBS and anti-cheats. | On the host. The memory goes to Studios, and nothing conflicts. A sandbox is an option later.                                                                          |
| Sync                 | One-way. The map, terrain and lighting are not synced, and Studio edits to scripts are overwritten.                                | Both ways, the whole place in git, through our Rojo fork (M1).                                                                                                         |
| Playtest verdict     | A PASS needs the console read and the latest build.                                                                                | A PASS needs four facts with evidence: the hash of each script, console markers, every step finished, every expected result true. INCONCLUSIVE has named reasons (M2). |
| Multi-player tests   | 1 or 2 players, and no screenshots.                                                                                                | As many players as memory allows, with a capture per client (M4).                                                                                                      |
| Previews             | UI, animation and effect previews in the app, which the docs call approximate.                                                     | Real Studio captures first, then rur and ror, measured against Studio (later).                                                                                         |
| Existing games       | No import, and roblox-ts only.                                                                                                     | Import a Rojo project, in Luau or roblox-ts (M4).                                                                                                                      |
| Permissions          | No approval per tool.                                                                                                              | Each tool call that needs approval shows in the hub (M1).                                                                                                              |
| Versions             | Agent CLIs are not pinned.                                                                                                         | Every tool is pinned and checked, and an upgrade is deliberate (M0).                                                                                                   |
| Memory               | A notes folder inside the game.                                                                                                    | A memory per project that both agents read and write, kept outside the repo and editable in the hub (M1).                                                              |
| Usage                | AI quota is hidden.                                                                                                                | Cost and tokens per thread, where the agent reports them (M1).                                                                                                         |
| Projects             | 8 open at most.                                                                                                                    | No fixed limit.                                                                                                                                                        |
| Merging agents' work | One machine per environment, and an idle agent resolves merge conflicts.                                                           | Every thread's branch is reviewed with its verdicts before it merges (M3).                                                                                             |

### To match

After M3, Hephaistos catches up with the rest of Vibestarter, in this order:

1. **Studio depth (M4).** Audits of the map, rigs, assets, UI and performance. Device profiles. Multi-player tests. Filming. Freeze detection within 20 s. Pause and resume of every thread.
2. **Assets (M5).** An asset library per project with revisions and provenance, image and icon generation, sound and music, 3D through Blender and remote generation, an Accept before anything uploads, and a game map.
3. **Go live (M6).** The game page (title, description, thumbnails, icon), thumbnail generation, a release history with rollback, server restarts, a maintenance fix, scheduled releases, and several places per game.
4. **After launch (M7).** Analytics with an event plan, and community tools such as a Discord setup and a wiki.
5. **Comfort.** Voice dictation, a pane grid with tabs per project, notifications for questions only, and a docs tool for agents.

## Roadmap

Each milestone ends with a check that proves it, run on the laptop.

| Milestone       | Scope                                                                                                                                                                                                                                                                                                         | Done when                                                                                                                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0 The loop     | Electron app, project list, create a game from the template, toolchain manager, one Claude Code thread per project, the Studio supervisor with one session, Hephaistos Sync installed by the hub with sync and the Studio tools, the gateway with `build` and `studio_*`, and a Publish button with an Accept | From an empty hub: create a game, spawn an agent, the agent changes the game and shows the change in Studio, and an Accept publishes it to a staging place                                                      |
| M1 Many agents  | Codex adapter, parallel threads, presets, permissions in the UI, cost per thread, memory and `memory_*`, one Studio per thread, sync both ways with the map in git                                                                                                                                            | Two threads, one per agent, work at once on one project. Each drives its own Studio, no Studio call reaches the other thread's Studio, and a part one agent places in Studio shows up as a file in its worktree |
| M2 Proof        | `playtest` with the full verdict, scenarios in the template                                                                                                                                                                                                                                                   | The acceptance cases of the old engine give the same verdicts: PASS, each FAIL, each INCONCLUSIVE, the stale place                                                                                              |
| M3 Ship well    | Staging then live, the review screen with diff, verdicts and screenshots for each thread's branch before it merges, publish records, the skills pack, and the template extras                                                                                                                                 | A game goes from a new folder to the live place with two Accepts, and the record names the commit                                                                                                               |
| M4 Studio depth | Audits, device profiles, multi-player tests, filming, freeze detection, pause and resume, import of an existing Rojo project                                                                                                                                                                                  | See [To match](#to-match)                                                                                                                                                                                       |
| M5 Assets       | Asset library, image, icon, sound and music generation, 3D, the game map                                                                                                                                                                                                                                      |                                                                                                                                                                                                                 |
| M6 Go live      | Game page, thumbnails, release history and rollback, restarts, scheduled releases, several places                                                                                                                                                                                                             |                                                                                                                                                                                                                 |
| M7 After launch | Analytics and community tools                                                                                                                                                                                                                                                                                 |                                                                                                                                                                                                                 |

M4 to M7 get their "done when" checks when they start. Later, in no fixed order: offline checks, macOS, and a sandbox for agents.

### Offline checks, later

Three tools let an agent check its work without starting Studio. They are out of v1, and they come back as gateway tools once the Studio path works.

| Tool                                                                        | What it would give                                                   | Measured or stated                                                          |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [ree](https://github.com/Anime-Vanguards/roblox-engine-emulator)            | Jest specs and server or loopback simulations of the game's own Luau | A spec run took 0.17 s, against 17 s in Studio                              |
| [rur](https://github.com/Anime-Vanguards/roblox-ui-renderer) (`rur-native`) | UI renders and visual diffs against a git ref                        | Its README states 99.99994 % of pixels within 2/255 of Studio on 44 stories |
| [ror](https://github.com/Anime-Vanguards/roblox-object-renderer)            | 3D renders, effect videos, and draw-call and triangle estimates      | Needs a GPU                                                                 |

## Commercial use

Selling the hub needs these settled first. None of them blocks personal use.

- **Agent sign-in.** The Agent SDK docs say: "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK. Use the API key authentication methods described in the Quickstart instead." A product for others therefore uses API keys, or gets Anthropic's approval. The Codex terms for third-party products still have to be checked. The adapter keeps the sign-in method separate so it can change.
- **Branding.** The same docs forbid naming a product "Claude Code" or imitating its look. Allowed labels include "Claude Agent".
- **Distribution.** Code signing, auto-update, crash reports with no personal data, and a privacy policy.
- **Roblox.** The terms of Open Cloud and of the Roblox platform for automated publishing.

## Open decisions

- How the hub talks to Codex: the SDK or the app-server protocol of the CLI.
- How the map, terrain and lighting are stored as files for sync both ways.
- How upstream Rojo releases are merged into `sync/`. `git subtree` is the first candidate.
- How a thread's branch reaches the main branch: a merge in the hub after review, or a pull request.
- Whether agents run on the host, as now, or in a sandbox later.
