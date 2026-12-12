---
name: typescript-best-practices
description: Change roblox-ts types, state transitions or network contracts in this starter.
---

Put message payloads in `src/shared/network.ts`. Check untrusted values at runtime before narrowing them. Keep server-only fields such as receipt IDs out of the replicated State.

Use readonly inputs for pure transitions. When changing a Save, preserve fields outside the public State. Exercise the transition with an existing receipt history.

Use the project's compiler types for Roblox APIs. Keep Node and Bun imports in tests outside src/. Run `bun run compile` to catch unsupported roblox-ts constructs.
