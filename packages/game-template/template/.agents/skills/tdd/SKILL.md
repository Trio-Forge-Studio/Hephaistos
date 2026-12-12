---
name: tdd
description: Reproduce a game bug or implement a rule with a failing test first.
---

Choose the cheapest check that can observe the error. For pure TypeScript without Roblox globals, run a Bun test outside src/ with `bun test`. For a player interaction, write a scenario under scenarios/ and use the hub's playtest tool when available.

Start from a known state, perform one action and assert the resulting value. Run it before the fix. Confirm it fails on the wrong result. A missing module or unavailable session leaves the reproduction unproven.

Make the smallest fix, rerun the same check, then refactor while it stays green. For example, grant one receipt twice across a JSON round trip and check that the second grant preserves both the balance and the receipt history.
