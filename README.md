# Hephaistos

Hephaistos is a Windows desktop hub for building Roblox games with coding agents. Open each game in a tab. Give Claude Code a task in a separate Git worktree, check the build in a Forge-managed Studio and review a commit before publishing to staging.

M0 is in progress. One managed Studio can run at a time. The desktop and server have passed the live edit and sync check. A real staging upload still needs human approval.

## Run it

Install Git and [Vite+](https://viteplus.dev) on Windows x64. Run these commands from the repository root.

```sh
vp install
vp run dev
```

Sign in to Claude Code for agent turns. Install Roblox Studio and sign in before opening a managed session. The hub provisions the pinned game tools on first use.

| Shortcut                  | Action                  |
| ------------------------- | ----------------------- |
| Ctrl+N                    | Create a game           |
| Ctrl+P                    | Find a project          |
| Ctrl+Tab / Ctrl+Shift+Tab | Switch project tabs     |
| Ctrl+W                    | Close a tab             |
| Ctrl+,                    | Show system diagnostics |

Open a thread and use **Request review** after committing the game changes. Enter the staging universe and place IDs and a staging-only Open Cloud key in the hub. Check the destination in the native dialog before choosing **Accept**. The first successful publication fixes that project's staging destination.

[AGENTS.md](AGENTS.md) lists the build, test and smoke commands.

| Document                                     | Content                                                                                                 |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [`docs/spec.md`](docs/spec.md)               | What the hub does, its architecture, the stack, the roadmap, and what selling it would need             |
| [`docs/lessons.md`](docs/lessons.md)         | What the first Hephaistos proved about Studio, ree, the compiler, the playtest verdict and the template |
| [`docs/vibestarter.md`](docs/vibestarter.md) | What Vibestarter 4.6.0 does, the bar Hephaistos must clear                                              |

## Contributing

Hephaistos takes no outside pull requests and no outside issues. The agents that work on it follow [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

## License

Hephaistos has no license. Copyright 2026 Hezaerd. All rights reserved. The repository is public, but you have no right to use, copy, change or share the code beyond what the GitHub terms of service allow.
