# Hephaistos

Hephaistos is a Windows desktop hub for building Roblox games with coding agents. Open each game in a tab. Give Claude Code or Codex a task in a separate Git worktree, check the build in a Forge-managed Studio and review a commit before publishing to staging.

M0 is in progress. One managed Studio can run at a time. The desktop and server have passed the live edit and sync check. A real staging upload still needs human approval.

## Install on Windows x64

Download `Hephaistos-Setup-X.Y.Z-x64.exe` from [GitHub Releases](https://github.com/Trio-Forge-Studio/Hephaistos/releases). The installer and app are unsigned, so Windows may show an unknown publisher warning. Setup installs Hephaistos for your Windows account.

Install Git for project work. Install Roblox Studio and sign in before opening a managed session. Uninstalling Hephaistos keeps your projects and the profile in `%APPDATA%\Hephaistos`.

If your version has no update controls in **Settings > About**, run the latest installer once under the same Windows account. Leave your existing installation in place.

Hephaistos checks GitHub Releases at startup and every four hours. Updates download in the background and install when you quit. Open **Settings > About** to check manually or retry a failed download.

Select **Restart to update** in the title bar even while agents are working. Finish any staging uploads first. By default, eligible threads continue when Hephaistos reopens. Turns waiting for approval or without a confirmed provider session won't resume. You can turn off **Continue threads after restart** in **Settings > Providers**.

These personal builds are unsigned. The updater verifies the download against the checksum in the release metadata and trusts whoever can publish to this repository.

## Run from source

Install Git and [Vite+](https://viteplus.dev) on Windows x64. Run these commands from the repository root.

```sh
vp install
vp run dev
```

Sign in to Claude Code or Codex for agent turns. The hub provisions the pinned game tools on first use.

Ask an agent to start an independent thread, delegate a task to a subagent, or message another thread in the same game. For example, try "Launch a Codex thread to plan the lobby. Delegate a review of the spawn rules to Claude and ask it to send its findings to the lobby thread." Each agent gets a separate worktree. The sidebar shows which threads need approval. Open a subagent and click **Subagent of** to return to its parent.

When a subagent finishes, its result automatically starts a new turn in the parent thread. If the parent is busy, the result waits in its queue. **Stop** on the parent prevents outstanding subagents from waking it again.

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

## Build and release the installer

Run `vp install --frozen-lockfile` and `vp run installer` on Windows x64. The build writes `out/windows/Hephaistos-Setup-X.Y.Z-x64.exe` and tests the unpacked app with a temporary profile. Run `vp run smoke:packaged --create` to check project creation and restart.

To publish, set `version` in [apps/desktop/package.json](apps/desktop/package.json) and merge the change. Tag that commit with the matching version and push the tag. For example, for version `0.1.0`, run these commands on the merged commit.

```sh
git tag v0.1.0
git push origin v0.1.0
```

The [Windows release workflow](.github/workflows/release.yml) checks the tag, runs the checks and tests, then builds and installs Hephaistos. After the installed app passes its smoke test, the workflow uploads the tested installer, its `.blockmap` and `latest.yml` to the same GitHub release. Keep all three files together so installed copies can find the release and download changed blocks.

## Contributing

Hephaistos takes no outside pull requests and no outside issues. The agents that work on it follow [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

## License

Hephaistos has no license. Copyright 2026 Hezaerd. All rights reserved. The repository is public, but you have no right to use, copy, change or share the code beyond what the GitHub terms of service allow.
