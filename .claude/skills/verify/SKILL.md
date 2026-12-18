---
name: verify
description: Pick and run the check that proves a Rofoundry change, from `vp run check` up to the smoke runs and headless screenshots. Use before a commit and whenever you need to see a change working in the built app.
---

# Verify a Rofoundry change

Run the cheapest check that proves the change, then name the command and what it printed. The smoke runs take minutes, so run them only for the areas below.

| What changed                                                | Run                                                                                   |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Anything                                                    | `vp run check`. It must pass before a commit                                          |
| Logic covered by unit tests                                 | `vp run test`, or `vp test run <file>` in the package for one file                    |
| The desktop, the server, the contracts or a migration       | `vp run build`, then `vp run smoke`                                                   |
| `apps/server/src/wsl`, or a server feature that edits files | Add `--wsl=Debian` to the smoke you run                                               |
| Accounts, sign-in or device approval                        | `vp run smoke:auth`                                                                   |
| The game template                                           | `node packages/game-template/verify.mjs` and the template's `game-verification` skill |

- `vp run smoke` starts on `apps/desktop/scripts/fixtures/smoke.sqlite`, a database left by an older build. The app must migrate it and open its seeded thread.
- A `--wsl` run seeds the Linux database and removes its Linux profile on exit.
- Server tests that start git time out at 5 s when many worktrees run at once. Rerun a failed file alone before you treat it as a failure.

## Look at the app headless

Use `vp run headless` to look at or try a change. It needs `vp run build`, shows no window, and keeps its profile, log and screenshots in `.headless/`. A visible window (`vp run start`, `vp run dev` or `--headed`) takes over the user's desktop, so open one only when the user asks.

- `vp run headless start --size 760x520` starts it. `vp run headless` with no command lists the rest: `eval`, `wait`, `hover`, `click`, `type`, `press`, `theme`, `shot` and `stop`.
- For a project with a thread, run `vp run smoke` once, then start with `--profile <folder>\home`, where `<folder>` holds the `window.png` that the smoke printed. `--profile` refuses the real and dev data folders.
- If `start` exits with code 13, retry once.
- Run `vp run headless stop` when you are done.

## Screenshots for a pull request

A pull request that changes desktop UI carries screenshots of the built app in the light and dark modes of the Default theme. Take them on a disposable profile with `vp run headless theme light` or `dark`, then `vp run headless shot`. Close Settings before you switch the theme. Never include a Studio screenshot: it shows a real Roblox account.
