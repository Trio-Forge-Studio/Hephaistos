---
name: roblox-monetization
description: Implement developer product rewards and verify receipt replay.
---

Use supplied product IDs and amounts in `src/shared/config.ts`. Leave products empty without real IDs. Show the reward before the player chooses to buy.

Keep one ProcessReceipt handler in `src/server/store.ts`. Use PurchaseId to deduplicate in `src/server/purchases.ts`. Persist the reward and receipt together. Return PurchaseGranted only after the receipt appears in LastSavedData. Retry later on missing sessions, unknown products or unconfirmed saves.

Simulate duplicate delivery before and after saving, plus two distinct purchases of the same product. Check the resulting balance and receipt keys without spending Robux.
