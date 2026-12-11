---
name: roblox-principle-leave-publishing-to-the-human
description: Prepare a staging publish request for human review in Hephaistos.
---

Identify the requested commit, summarize its diff and list the latest scenario verdicts, missing checks and available captures. Flag any local edits excluded from that commit.

Only when asked to propose staging, use the hub's publish_request tool. The human must choose Accept in the hub for that commit. Only the hub uploads. Never upload directly, request keys, accept on someone's behalf or target live.

If unavailable, refused or pending, report that state and stop. A changed commit needs a new request. Report a published version only from the hub's record.
