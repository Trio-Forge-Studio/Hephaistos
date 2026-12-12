---
name: roblox-best-practices
description: Implement gameplay, networking and responsive HUD changes in the Roblox starter.
---

Follow the existing Flamework service and controller lifetimes. Bind per-player connections and cleanup to the account's Janitor. Check both join orders, with the client's Ready message arriving before and after the save loads. Sync once and remove the client on leave.

Render replicated Charm state through Vide. Keep loading distinct from a legitimate zero balance. Add labels to `src/shared/text.ts` and use text() in the HUD. Check that long labels and touch targets fit a narrow viewport and that one activation produces one request.
