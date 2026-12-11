# Hephaistos

Hephaistos is a desktop hub where coding agents build a Roblox game, from an empty folder to a published place. It holds the projects, the Claude Code and Codex agents that work on them, a memory per project, and the tools that let an agent check its own work.

The project restarted on 11 December 2026. Electron starts a local server and opens the React UI. The UI reads projects and diagnostics over authenticated WebSocket RPC. The first milestone, a game that goes from an empty hub to a published place, is not finished.

## Run it

Hephaistos runs on Windows. Install [Vite+](https://viteplus.dev), then:

```sh
vp install
vp run dev
```

[AGENTS.md](AGENTS.md) lists the other commands.

| Document                                     | Content                                                                                                 |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [`docs/spec.md`](docs/spec.md)               | What the hub does, its architecture, the stack, the roadmap, and what selling it would need             |
| [`docs/lessons.md`](docs/lessons.md)         | What the first Hephaistos proved about Studio, ree, the compiler, the playtest verdict and the template |
| [`docs/vibestarter.md`](docs/vibestarter.md) | What Vibestarter 4.6.0 does, the bar Hephaistos must clear                                              |

## Contributing

Hephaistos takes no outside pull requests and no outside issues. The agents that work on it follow [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

## License

Hephaistos has no license. Copyright 2026 Hezaerd. All rights reserved. The repository is public, but you have no right to use, copy, change or share the code beyond what the GitHub terms of service allow.
