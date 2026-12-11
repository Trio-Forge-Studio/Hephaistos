---
name: roblox-principle-server-authority
description: Review remote messages, action limits and rewards for server authority.
---

Treat a client message as a request. Use the sender supplied by the server, require an active session and check eligibility, ranges and action rate before mutation. Derive costs and rewards from server state and config. Never trust a client balance, target account or receipt.

Try a repeated request, a request before loading and an invalid target. Verify that rejected actions leave both saved and replicated values unchanged. Check that a valid action only updates its owner's signal.
