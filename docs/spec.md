# Hephaistos: product spec

Status: draft of 11 December 2026. Nothing here is built yet.

## What it is

Hephaistos is a desktop hub where coding agents build a Roblox game from an empty folder to a published place. It holds the projects, the agents that work on them, the memory of each project, and the tools the agents need to check their own work and ship it.

It plays the same role as [Vibestarter](https://vibestarter.pro). It differs in one way that matters: **the tools decide, not the agent.** A playtest verdict comes from the tool, with evidence for every fact behind a PASS. [Lessons](lessons.md) records how the first Hephaistos did that.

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
│   ├─ Studio supervisor   rbx-forge sessions, one Studio and one rojo serve per thread
│   ├─ Toolchain manager   rokit, Bun, Rojo, rbx-forge at pinned versions
│   └─ Publisher           Open Cloud, behind an approval
├─ Hephaistos Sync         Studio plugin: a fork of the Rojo plugin, with the hub's tools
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

| Agent | Library | Notes |
|---|---|---|
| Claude Code | `@anthropic-ai/claude-agent-sdk` | Runs the Claude Code binary. Loads skills, memory and MCP servers like Claude Code. |
| Codex | Codex SDK (`@openai/codex-sdk`, to confirm) | Runs the Codex CLI. |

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

| Tool | What it does | Needs Studio |
|---|---|---|
| `build` | Compiles and lints the game. Returns structured errors with file and line. | No |
| `studio_query` | Reads the instance tree and properties of the edit place. | Yes |
| `studio_run` | Runs Luau in the edit place. | Yes |
| `studio_logs` | Reads the output of Studio. | Yes |
| `studio_screenshot` | Captures the viewport. | Yes |
| `playtest` | Replays a scenario and returns PASS, FAIL or INCONCLUSIVE with reasons and evidence. | Yes |
| `memory_*` | Reads, searches and writes the project memory. | No |
| `publish_request` | Asks the human to publish a build. Returns when the request is approved or refused. | No |

- **The verdict follows [Lessons](lessons.md#the-playtest-verdict).** The four facts behind a PASS, the named INCONCLUSIVE reasons and their precedence carry over unchanged. The port from Rust to TypeScript is a rewrite with the same acceptance cases.
- **Scenarios keep the format of [Lessons](lessons.md#the-scenario-format).** The tool owns the control flow, and the file owns the Luau reads. They live in `scenarios/` in the game repository, outside `src/`.
- **The `studio_*` tools go through Hephaistos Sync.** The hub sends each call to the plugin of the calling thread's Studio, so it can never reach another thread's Studio.

### Studio supervisor

- **One Studio per thread, with no fixed limit.** Each thread that needs Studio gets its own session on its own worktree: a place file, a `rojo serve` on its own port, and an rbx-forge Studio. The hub starts a session on the first Studio call and keeps it open until the thread ends or the user closes it.
- **Studio is visible.** The hub does not hide Studio windows, so you can watch each agent work. Each window shows which project and thread it belongs to.
- **Memory is shown, not limited.** How many agents run at once depends on the machine. One Studio takes 2.1 to 2.9 GB once the NVIDIA shader cache is cleared, and two ran together on the 15 GB laptop (see [Lessons](lessons.md#memory)). The hub shows the memory of each Studio and the memory left. When too little is left, it warns before it starts another one. It never refuses one.
- **Each call reaches the right Studio.** The hub knows each Studio by the session id its plugin reports (see [Hephaistos Sync](#hephaistos-sync)). It never acts on a Studio it did not start, and it never closes one.
- **The hub starts rbx-forge outside any job object,** so a session survives as long as the hub needs it.
- **Updates are visible.** When the Roblox installer runs, the hub says so and waits. It never reports a failure of the game instead.

### Hephaistos Sync

Hephaistos Sync is the hub's Studio plugin, as VibeStarter Sync is Vibestarter's. It is a fork of the plugin of [Rojo](https://github.com/rojo-rbx/rojo) 7.7.1 (the `plugin/` folder at tag `v7.7.1`), renamed, and it does two jobs:

- **Sync.** It keeps Rojo's sync code and protocol and connects to the `rojo serve` of its own worktree. The server stays the stock Rojo CLI at the pinned version, so the hub forks no Rust. The plugin and the CLI move to a new Rojo version together.
- **Tools.** It runs the hub's Studio tools: reading the instance tree, running Luau, reading the output, capturing the viewport with `CaptureService`, and starting and stopping a playtest. A plugin can only make HTTP requests, so it long-polls the hub for calls and posts back each result, as Rojo does with its server.

How it works:

- **Pairing.** When the hub builds a session's place, it adds a session record outside the synced tree: the session id and the two ports, and no secret. On load, the plugin reads that record and connects to that session only. In a place with no record, such as one you open yourself, it does nothing. This replaces the bridge and the tag of pull request #25 (see [Lessons](lessons.md#parallel-studios)).
- **One-time ids.** The hub accepts a plugin only for a session it started and while that Studio runs. The publisher builds from the commit, so a published place never holds a session record.
- **Install.** The hub writes the plugin file into Studio's local plugins folder (`%LOCALAPPDATA%\Roblox\Plugins` on Windows) at first launch and after each hub update. The plugin reports its version when it connects. On a mismatch, the hub reinstalls it and says which open Studios need a restart.
- **Next to Rojo.** It has its own name, toolbar and settings, so the stock Rojo plugin can stay installed.
- **Source.** The fork lives in `plugin/` in this repository, with the upstream tag and commit it started from. The hub builds it with Rojo into one `.rbxm` file.
- **Checks for M0.** Whether Studio asks the user to allow the plugin's requests to `localhost`, and whether a capture still fails with `rbxtemp` beside another Studio, as it did once in eight with robloxstudio-mcp.

### Toolchain manager

The hub installs and checks the external tools at pinned versions, with rokit where it can.

| Tool | Version | Use |
|---|---|---|
| Rojo | 7.7.1 | Sync |
| rbx-forge | 2.4.1 | Studio sessions |
| roblox-ts | 3.0.0 | Compiler |
| Bun | pinned | Packages and scripts |
| Hephaistos Sync | same as the hub | Studio plugin, built from `plugin/` |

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

## Roadmap

Each milestone ends with a check that proves it, run on the laptop.

| Milestone | Scope | Done when |
|---|---|---|
| M0 The loop | Electron app, project list, create a game from the template, toolchain manager, one Claude Code thread per project, the Studio supervisor with one session, Hephaistos Sync installed by the hub with sync and the Studio tools, the gateway with `build` and `studio_*`, and a Publish button with an Accept | From an empty hub: create a game, spawn an agent, the agent changes the game and shows the change in Studio, and an Accept publishes it to a staging place |
| M1 Many agents | Codex adapter, parallel threads, presets, permissions in the UI, memory and `memory_*`, one Studio per thread | Two threads, one per agent, work at once on one project. Each drives its own Studio, and no Studio call reaches the other thread's Studio |
| M2 Proof | `playtest` with the full verdict, scenarios in the template | The acceptance cases of the old engine give the same verdicts: PASS, each FAIL, each INCONCLUSIVE, the stale place |
| M3 Ship well | Staging then live, the review screen with diff, verdicts and screenshots, publish records, the skills pack, and the template extras | A game goes from a new folder to the live place with two Accepts, and the record names the commit |

Later, in no fixed order: offline checks, assets and Blender, multi-client and device playtests, static checks (floating parts, UI defects, performance), analytics, macOS, and a sandbox for agents.

### Offline checks, later

Three GPL tools let an agent check its work without starting Studio. They are out of v1, and they come back as gateway tools once the Studio path works.

| Tool | What it would give | Measured or stated |
|---|---|---|
| [ree](https://github.com/Anime-Vanguards/roblox-engine-emulator) | Jest specs and server or loopback simulations of the game's own Luau | A spec run took 0.17 s, against 17 s in Studio |
| [rur](https://github.com/Anime-Vanguards/roblox-ui-renderer) (`rur-native`) | UI renders and visual diffs against a git ref | Its README states 99.99994 % of pixels within 2/255 of Studio on 44 stories |
| [ror](https://github.com/Anime-Vanguards/roblox-object-renderer) | 3D renders, effect videos, and draw-call and triangle estimates | Needs a GPU |

## Commercial use

Selling the hub needs these settled first. None of them blocks personal use.

- **Agent sign-in.** The Agent SDK docs say: "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK. Use the API key authentication methods described in the Quickstart instead." A product for others therefore uses API keys, or gets Anthropic's approval. The Codex terms for third-party products still have to be checked. The adapter keeps the sign-in method separate so it can change.
- **Branding.** The same docs forbid naming a product "Claude Code" or imitating its look. Allowed labels include "Claude Agent".
- **GPL tools.** When the offline checks come back: ree, rur and ror are GPL. The hub would start their binaries as separate programs and link none of their code, and download them through rokit rather than bundle them. A lawyer should confirm this before a sale.
- **Rojo is MPL-2.0.** The licence works file by file: the files of Hephaistos Sync that come from Rojo stay under MPL-2.0 with their notices, and their source, changes included, must be available to anyone who gets the plugin. New files can use any licence. The plugin credits Rojo, and its name must not suggest that it is Rojo.
- **Other licences.** Check the licences of rbx-forge, the pstack and tristack skills, and every library of the template before shipping them.
- **This repository has no licence.** It is public, with all rights reserved.
- **Distribution.** Code signing, auto-update, crash reports with no personal data, and a privacy policy.
- **Roblox.** The terms of Open Cloud and of the Roblox platform for automated publishing.

## Open decisions

- The renderer framework. React is the default proposal.
- How the hub talks to Codex: the SDK or the app-server protocol of the CLI.
- How a thread's branch reaches the main branch: a merge in the hub after review, or a pull request.
- Whether agents run on the host, as now, or in a sandbox later.
