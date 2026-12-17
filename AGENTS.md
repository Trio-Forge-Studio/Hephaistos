# Agent instructions

Rofoundry is a desktop hub where coding agents build Roblox games and check their own work. It is an Electron app built on Effect 4. The project restarted on 11 December 2026. Until 16 December 2026 the product was named Hephaistos, and the engine that came before the restart keeps that name in these docs. The app shell exists, and the first milestone, M0, is not finished.

Read [docs/spec.md](docs/spec.md) before you change anything. It holds the architecture and the roadmap. [docs/lessons.md](docs/lessons.md) holds what the first Hephaistos proved. Check it before you decide how to drive Studio, ree, the compiler or a playtest.

## Layout

```text
apps/
  desktop/          Electron shell, React UI and server lifecycle
    src/main/       Window, native APIs, server supervision and bootstrap IPC
    src/preload/    Sandboxed bootstrap for the renderer
    src/renderer/   React UI and Effect atoms
    src/shared/     Desktop bootstrap types and IPC channel
    scripts/        Dev, start, headless and smoke launchers
  server/           Local Effect RPC server and product services
    src/persistence/ SQLite and Drizzle schema
    drizzle/        SQL migrations written by Drizzle Kit
  cloud/            Cloudflare Worker for accounts and sign-in. Deployed to staging and production
    src/            Worker, Better Auth setup and Drizzle schema
    drizzle/        SQL migrations written by Drizzle Kit
    scripts/        Deploy, guard and smoke scripts that the deploy workflow runs
  web/              Static landing site, account pages and device approval
packages/
  contracts/        Effect schemas, RPC definitions and client transport
  game-template/    Locked Roblox game starter and clean-copy verification
docs/
  spec.md           The product spec, the stack and the roadmap
  lessons.md        What the first Hephaistos proved
  vibestarter.md    What Vibestarter 4.6.0 does, the bar Rofoundry must clear
  cloud.md          Pricing decisions, what the cloud Worker does, the backend sketch and addon ideas
  cloud-deploy.md   How the Worker and the website deploy: staging, production and CI
```

The code of the first Hephaistos is in the git history at commit `1cb4bae`. Read it with `git show 1cb4bae:<path>`, and do not restore it into the tree as it is.

## Commands

Run them from the repository root. `vp` is [Vite+](https://viteplus.dev). It takes the Node version from `.node-version` and the pnpm version from `package.json`.

| Command                | What it does                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| `vp install`           | Installs the dependencies                                                                          |
| `vp run check`         | Checks the format, the lint rules and the types                                                    |
| `vp fmt`               | Fixes the format                                                                                   |
| `vp run test`          | Runs the unit tests                                                                                |
| `vp run build`         | Builds the local server, Electron main process, preload and renderer                               |
| `vp run smoke`         | Starts the built app on an empty data folder, checks what its window shows, and saves a screenshot |
| `vp run smoke:auth`    | Checks account and device flows in Chromium against a local Worker and saves screenshots           |
| `vp run smoke:project` | Creates a temporary game and worktree, then checks the thread after restarting Electron            |
| `vp run dev`           | Starts the app with hot reload. Its data goes to `.rofoundry/`, never to the real data folder      |
| `vp run start`         | Starts the built app on the real data folder, `%APPDATA%\Rofoundry`                                |
| `vp run headless`      | Runs the built app offscreen on a throwaway profile, and drives and screenshots it                 |

- `vp run check` must pass before a commit. A lint rule is an error or it is off.
- `vp run smoke` needs `vp run build` first. It is the proof for any change to the desktop, server or contracts.
- `vp run smoke:project --stories=light` and `--stories=dark` also open the starter story, comment on it and add the comments to the draft. No workflow runs them, because they need Studio installed for its fonts. Run both after a change to the composer, the Assets view or the story viewer.
- Add `--wsl=<distro>` to either smoke command to run it on the WSL2 Linux engine, for example `vp run smoke:project --wsl=Debian --stories=dark`. The run creates the game in Linux and removes its Linux profile on exit. Run it after a change to `apps/server/src/wsl` or to a server feature that touches files.
- Both smoke commands render offscreen by default. To watch a run, use `vp run smoke --headed` or `vp run smoke:project --headed`.
- To look at or try a change in the app, use `vp run headless`. It needs `vp run build`, shows no window, and keeps its profile, log and screenshots in `.headless/`. Never open a visible window to check your work (`vp run start`, `vp run dev` or `--headed`) unless the user asks: it takes over their desktop.
- `vp run headless start --size 760x520` starts it, and `vp run headless` with no command lists the rest: `eval`, `wait`, `hover`, `click`, `type`, `press`, `theme`, `shot` and `stop`. Stop it when you are done.
- For a project with threads, run `vp run smoke:project` once and start with `--profile <folder>\home`, where `<folder>` holds the `window.png` that the smoke prints. `--profile` refuses the real and dev data folders.
- pnpm does not download Electron's binary. The launchers download it on their first run.
- To change the database, edit `apps/server/src/persistence/schema.ts`, then run `vp exec drizzle-kit generate --name <name>` in `apps/server`. Never edit a migration that is merged.

## Code

- **Effect 4, not Effect 3.** Many names changed. Read `apps/desktop/node_modules/effect/AGENTS.md` and the code next to yours before you write from memory. [t3code](https://github.com/pingdotgg/t3code) is the reference for an Electron app on Effect.
- **Services.** A service is a `Context.Service` class with a `static readonly layer`. Compose desktop layers in `apps/desktop/src/main/main.ts` and server layers in `apps/server/src/main.ts` and `apps/server/src/Server.ts`.
- **Errors.** An error is a `Schema.TaggedError`. Main-process code uses no `try`, no `throw` and no `async`, except inside a callback that Electron calls.
- **RPC.** Add each product operation to `packages/contracts/src/index.ts`, implement its handler in `apps/server/src/Server.ts`, and call it in `apps/desktop/src/renderer`. Server services have no Electron dependencies. Reserve desktop IPC for bootstrap and native actions. The preload imports only `channels.ts` and Electron.
- **Tests run on Linux.** The release runs `vp run test` on Ubuntu. Gate a test that needs Windows with `it.runIf(process.platform === "win32")`. The release runs every test file that contains that call on Windows.
- **One Node version.** The desktop and its server run on the Node inside Electron, and `.node-version` names the same version for the tooling and the tests. When you update Electron, update `.node-version` and `engines.node` in `package.json` with it. `vp run smoke` fails when they differ.

## Rules

- Never start Studio by hand. The hub starts it through rbx-forge. One Studio uses 2.1 to 2.9 GB once the NVIDIA shader cache is cleared, on a laptop with 15 GB.
- Run rbx-forge as `bun x forge`. It refuses to run under pnpm.
- Fix the version of every dependency and every external tool.
- Prove a change with a check that ran, and name the command and what it printed. A build that compiles proves nothing about a game.
- Include screenshots of desktop UI changes in the initial pull request description. Capture the built app in both light and dark modes of the Default theme using a disposable profile, with `vp run headless theme light` or `dark` and `vp run headless shot`. Refresh the screenshots when the UI changes and verify they render on GitHub.
- Studio screenshots show a real Roblox account. Never commit them.
- This repository is public. Never commit a secret, a token or personal data.
- Add no co-author line and no "generated with" line to a commit.
