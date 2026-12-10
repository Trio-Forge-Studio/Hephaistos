# Hephaistos

Hephaistos is a Windows app for building Roblox games with coding agents. Its job is to let an agent verify its own work. The agent builds the game, syncs it to Roblox Studio and reads the evidence, and no person clicks in Studio.

The project is in phase 1. Phase 0 ran trials on the tools that Hephaistos relies on. Phase 1 builds the engine first.

| Folder | Content |
|---|---|
| [`games/nest-raid/`](games/nest-raid/README.md) | Nest Raid, the small roblox-ts game that every trial runs against. |
| [`trials/`](trials/README.md) | The phase 0 trials and their results. |
| [`engine/`](engine/README.md) | The engine, a Rust command named `heph` with no UI. An agent calls it to check its work. |
| [`template/`](template/README.md) | The game template. `template/game/` holds the files of a new game, and the scripts next to it create a game and check it. |

## Contributing

Hephaistos takes no outside pull requests and no outside issues. The agents that work on it follow [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

## License

Hephaistos has no license. Copyright 2026 Hezaerd. All rights reserved. The repository is public, but you have no right to use, copy, change or share the code beyond what the GitHub terms of service allow.
