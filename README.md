# Hephaistos

Hephaistos is a Windows app for building Roblox games with coding agents. Its job is to let an agent verify its own work. The agent builds the game, syncs it to Roblox Studio and reads the evidence, and no person clicks in Studio.

The project is in phase 0. This phase runs trials on the tools that Hephaistos relies on, before any part of the app exists.

## Layout

| Folder | Content |
|---|---|
| [`game/`](game/README.md) | Nest Raid, a small roblox-ts game. Every trial runs against it, and it grows with each part of Hephaistos. |
| [`trials/`](trials/README.md) | The phase 0 trials. Each trial is one script that runs its checks and gives a verdict. |
| `trials/scenarios/` | Scenarios that play the game in a hidden Studio. |

## Results of phase 0

| Trial | Question | Verdict |
|---|---|---|
| E1 | Can an agent use a hidden Roblox Studio with no person at the keyboard? | Passed in 3 runs of 3. The splash screen and the main window of Studio still show for a few seconds at launch. |
| E2 | Does standard roblox-ts with Flamework build a game on Tether, Charm and Vide? | Passed. A full build takes about 3 s plus 21 ms per file. |
| E3 | Can Jest specs give a report in 5 s or less? | Passed in ree, with a median of 0.17 s. |
| E4 | How many Studios fit in the memory of the laptop? | One. A second Studio runs out of memory while it starts. |
| E5 | Can a save library load, save and release a profile outside Studio? | Passed, with ProfileStore and with DataForge. |

The [trials README](trials/README.md) gives the checks, the measurements and the limits of each trial.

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

## Contributing

Hephaistos takes no outside pull requests and no outside issues. [CONTRIBUTING.md](CONTRIBUTING.md) holds the rules for the agents that work on it, and [AGENTS.md](AGENTS.md) lists the commands and the rules of the repository.

## License

Hephaistos has no license. Copyright 2026 Hezaerd. All rights reserved.

The repository is public, but that grants no right to use, copy, change or share the code. The [GitHub terms of service](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service#5-license-grant-to-other-users) let you view the repository and fork it on GitHub. No other right is granted.

The dependencies keep their own licenses.
