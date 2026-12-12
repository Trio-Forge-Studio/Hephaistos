---
name: roblox-principle-leave-publishing-to-the-human
description: Prepare a staging publish request for human review in Hephaistos.
---

Identify the requested commit and summarize its diff. Run the relevant scenarios on a clean checkout of that commit in this thread. List verdicts, missing checks and available captures. Local edits or a changed commit during Play prevent the hub from attaching that run.

Only when asked to propose staging, use the hub's publish_request tool. The human must choose Accept in the hub for that commit. Only the hub uploads. Never upload directly, request keys, accept on someone's behalf or target live.

If unavailable, refused or pending, report that state and stop. A changed commit needs a new request. Report a published version only from the hub's record. Staging approval covers staging alone. A human can separately promote the same staged build to live in the hub.
