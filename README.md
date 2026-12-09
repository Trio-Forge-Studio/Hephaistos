# Hephaistos

Hephaistos is a Windows app for building Roblox games with coding agents. Its job is to let an agent verify its own work. The agent builds the game, syncs it to Roblox Studio and reads the evidence, and no person clicks in Studio.

The project is in phase 0. This phase runs trials on the tools that Hephaistos relies on, before any part of the app exists.

## Layout

| Folder | Content |
|---|---|
| `game/` | A small roblox-ts game. Every trial runs against it, and it grows with each part of Hephaistos. |
| `trials/` | The phase 0 trials. Each trial is one script that runs its checks and gives a verdict. |

## Requirements

- Windows, with Roblox Studio installed and signed in
- [Node.js](https://nodejs.org) 24.12 or later
- [Bun](https://bun.com)
- [Rokit](https://github.com/rojo-rbx/rokit)

## Install

```sh
cd game
bun install
rokit install

cd ../trials
bun install
```

Every tool has a fixed version, in `game/package.json`, `game/rokit.toml` and `trials/package.json`.

## Trial E1, the Studio loop

E1 checks that an agent can use Roblox Studio with no person at the keyboard. [rbx-forge](https://github.com/christopher-buss/rbx-forge) starts Studio with hidden windows and connects [Rojo](https://rojo.space) to it. [robloxstudio-mcp](https://github.com/Chrrxs/robloxstudio-mcp) then reads and controls that Studio.

```sh
cd trials
node e1.ts setup    # once: installs the robloxstudio-mcp plugin and does one visible run
node e1.ts          # three hidden runs from a cold start, then the verdict
```

During the setup run, accept the prompts that Studio shows. Close every Roblox Studio before a run.

Each run does these checks in order. A check is INCONCLUSIVE when a check it needs did not pass.

| Check | What it proves | How the script observes it |
|---|---|---|
| `preflight` | The run starts clean. | No Studio runs, no rbx-forge session runs, and the plugin of the fixed version is installed. |
| `hidden-start` | rbx-forge starts a hidden Studio. | `forge status` reports Studio as open, started by forge and hidden, and no Studio window is visible. |
| `auto-connect` | Rojo connects without a click. | `forge up --studio` returns after the first sync and prints no line of type `warning`. |
| `mcp-connects` | robloxstudio-mcp works in a hidden Studio. | Exactly one Studio registers with the server. |
| `edit-arrives` | An edit reaches Studio. | The script creates, changes and deletes a TypeScript file, and reads the result back from the script in Studio. |
| `screenshot-edit` | A hidden Studio gives a real frame. | The screenshot has at least 16 different colours. |
| `screenshot-play` | A playtest runs and gives a real frame. | The game prints its server message, and the screenshot has at least 16 different colours. |
| `clean-stop` | `forge down` leaves nothing behind. | No Studio process, no Rojo process, no lock file and no session remain. |
| `stayed-hidden` | Nobody had to click. | The script samples the Studio windows four times per second, and none shows after the launch. |
| `quiet-launch` | The launch does not disturb the person at the computer. | No Studio window shows during the launch, and none takes the keyboard focus. |

E1 passes when every check except `screenshot-play` and `quiet-launch` passes in all three runs. The script reports those two checks without counting them.

The script writes its result and its screenshots to `trials/results/`, which git ignores.

### Result on 9 December 2026

E1 passed in three hidden runs out of three, on one Windows 11 laptop with 15.4 GB of memory.

| Tool | Version |
|---|---|
| Roblox Studio | 0.750.0.7502041 |
| rbx-forge | 2.4.1 |
| Rojo | 7.7.1 |
| robloxstudio-mcp | 3.6.0 |
| roblox-ts | 3.0.0 |
| Node.js | 24.14.0 |
| Bun | 1.4.5 |

| Measurement | Value |
|---|---|
| `forge up --studio`, from a closed Studio to a synced hidden Studio | 16 to 17 s |
| A new or changed TypeScript file, from the write to the script in Studio | 1.5 to 1.6 s |
| A deleted TypeScript file, from the delete to the script gone in Studio | 0.8 s |
| `forge down`, from the command to no process left | 2 s |
| Memory of the hidden Studio with this game open, as working set | 5.6 GB |
| Memory of the same Studio during a playtest, as working set | 6.2 GB |

Both screenshots came from `CaptureService` inside Studio. The capture of the Studio window by the operating system, which robloxstudio-mcp keeps as a fallback, was not needed.

The trial found two limits:

- **A Studio update breaks the launch.** Studio updates itself when it starts. The process that rbx-forge launched then exits, and `forge up --studio` fails with `studio_launch_failed`. The Roblox installer reopens Studio afterwards, visible and with no Rojo server.
- **The launch is not silent.** `quiet-launch` failed in every run. The splash screen shows for about 3 seconds and the main window for about 2 seconds, and the main window takes the keyboard focus. After the launch, no window shows.

## Ownership

- rbx-forge is the only program that starts and stops Studio. The trial never calls `manage_instance` of robloxstudio-mcp.
- The trial script starts the robloxstudio-mcp server and stops it when the run ends.
- The script gives the verdict from what it observes. No agent judges the result.

robloxstudio-mcp installs a Studio plugin that can run any Luau. The plugin loads in every place that Studio opens on the computer, and it acts only while its server runs.
