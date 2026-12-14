# Deploying the cloud Worker

This document is a design. None of it is built. It explains how the Worker in `infra/cloud` reaches Cloudflare, how staging protects production, and how the pipeline avoids a deploy that would change nothing. [Cloud backend and paid features](cloud.md) describes the Worker itself.

Two reviewers tried to break an earlier draft with probes against the real code. [What was measured](#what-was-measured) lists what held and what is still unproven.

## The shape

```mermaid
flowchart LR
  PR[Pull request] --> CI[ci.yml: check and test, no secrets]
  M[Merge to main] --> V[check and test]
  V --> SP[Plan staging]
  SP -- changes --> SD[Deploy staging, then smoke test]
  SP -- no changes --> PP
  SD --> PP[Plan production]
  PP -- no changes --> X[Stop. Nothing is uploaded, nobody is asked]
  PP -- changes --> A{A maintainer approves}
  A --> PD[Deploy production, then check sign-in]
```

- A pull request runs the checks and gets no secret.
- A merge to `main` plans staging, then plans production. A stage whose plan finds no change is left alone.
- Production is planned only after staging is deployed and healthy at the same commit.
- A production deploy waits for a maintainer. A plan that finds no change asks nobody.

## How the pipeline knows that nothing changed

Alchemy already knows. It stores, per stage, a SHA-256 of the Worker bundle, of the Worker settings and bindings, and of each migration file. On the next deploy it compares and does nothing when they match. It does not upload the Worker again and it sends no migration query. The source is `Workers/WorkerProvider.ts` and `D1/Database.ts` in `@alchemy.run/cloudflare` 2.0.0-beta.88.

The pipeline asks Alchemy the same question before it acts. `Alchemist.plan` builds the plan and `Alchemist.hasChanges` returns one boolean. The `alchemy` CLI uses that same predicate to decide whether to ask for confirmation. The CLI has no exit code for "no changes", so a small script in `infra/cloud` calls the two functions and writes `changed=true` or `changed=false` for the workflow.

Every question of the form "is this stage behind?" has this one answer. The design keeps no record of its own.

| Option                                                     | Why not                                                                                                                                                                                             |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `on.push.paths` filters                                    | They miss a deploy that failed and never landed. The next merge that touches other files would skip the Worker, and the stage would stay behind.                                                    |
| A hash of the deploy inputs, compared with a stored marker | It is a second record of what is deployed, next to Alchemy's state. Two records can disagree.                                                                                                       |
| "Production runs when staging changed"                     | It forgets. After a failed production deploy or an expired approval, staging no longer changes, so production would wait for the next unrelated Worker change. A reviewer modelled four such cases. |
| Plan each stage on every merge to `main`                   | **Chosen.** It is exact, and a stage that fell behind for any reason shows up as "changes" on the next run. It costs one install and two bundle builds per merge, a few minutes on a free runner.   |

Three consequences follow from using Alchemy's own hash.

- **Do not bind the commit SHA into the Worker.** A binding that changes on every commit changes the settings hash, and every merge would deploy. GitHub's deployment record for the environment holds the commit instead.
- **A secret rotation deploys by itself.** The settings hash covers binding values. Change the secret in GitHub and run the workflow by hand. The plan reports a change.
- **The bundle must be deterministic.** It is. Two clean checkouts of one commit produced the same hash for all seven bundle files.

## Staging and production

### Two Cloudflare accounts

Staging and production each get a Cloudflare account. Cloudflare recommends this split in its infrastructure guidance.

The reason is the token. A Cloudflare API token can be limited to one Worker, but D1 permission covers every database in the account. In one account, the staging token could read the production database, which holds emails and password hashes. The staging token is also the one a developer will use for a personal stage.

Each account has its own Alchemy state store, created by `Cloudflare.state()`. A deploy to one account cannot read or write the other's state.

|                    | Staging                                            | Production                          |
| ------------------ | -------------------------------------------------- | ----------------------------------- |
| Cloudflare account | Its own, Workers Free                              | Its own, Workers Paid at $5 a month |
| Alchemy stage      | `staging`                                          | `prod`                              |
| Hostname           | `hephaistos-cloud-staging.<subdomain>.workers.dev` | `api.<domain>`, a custom domain     |
| D1 restore window  | 7 days                                             | 30 days                             |
| Email              | Resend test addresses only                         | Real recipients                     |
| Data               | Throwaway accounts. Never a copy of production     | Real accounts                       |

### Hostnames

The two hostnames must not share a registrable domain. A page on `staging.<domain>` can set a cookie for all of `<domain>`, and production would receive it. `workers.dev` is on the public suffix list, so the staging account's `workers.dev` subdomain is its own registrable domain. Staging therefore needs no second domain.

The Worker names are explicit, not generated, so `BASE_URL` is known before the first deploy.

### What a stage may be

`alchemy.run.ts` reads the stage and fails for any name that is not `staging`, `prod` or a personal `dev_` stage. With no `--stage` flag Alchemy picks `live_<user>`, so the guard also stops an accidental deploy from a laptop.

The stage name is not a workflow argument. Each GitHub environment sets `ALCHEMY_STAGE` next to its own credentials, and Alchemy reads that variable. A job cannot combine the `prod` stage with the staging account.

`alchemy destroy` skips the stack program, so the guard in `alchemy.run.ts` does not cover it. No workflow runs destroy. The script refuses to destroy `prod`.

## The workflows

| File               | Runs on                                              | Jobs                                                                 | Secrets            |
| ------------------ | ---------------------------------------------------- | -------------------------------------------------------------------- | ------------------ |
| `ci.yml`           | Every pull request, and called by `cloud-deploy.yml` | `vp run check` and `vp run @hephaistos/cloud#test` on `ubuntu-24.04` | None               |
| `cloud-deploy.yml` | Every push to `main`, and by hand                    | `verify`, `staging`, `production-plan`, `production`                 | Three environments |
| `release.yml`      | A version tag                                        | The Windows installer. Unchanged                                     | None new           |

`ci.yml` has no path filter. A filtered workflow that does not run leaves a required check pending forever. It also rejects a pull request that edits or deletes a file under `infra/cloud/drizzle` that exists on `main`.

### GitHub environments

| Environment       | Reviewer     | Holds                                                     |
| ----------------- | ------------ | --------------------------------------------------------- |
| `staging`         | None         | The staging account's token and the staging secrets       |
| `production-plan` | None         | The production account's token and the production secrets |
| `production`      | One required | The same values as `production-plan`                      |

All three accept the `main` branch only.

The plan needs the production secrets, because the settings hash covers them and the state store needs the token. So the production secrets are used on every merge, without an approval. The approval decides when production changes. It does not hide the production credentials from code on `main`. [Decided](#decided) names the stricter alternative that was turned down.

### The staging job

1. Take the `cloud-staging` concurrency group. A running deploy is never cancelled.
2. Apply the two guards below.
3. Plan.
4. When the plan has changes, deploy. Alchemy applies the migrations to D1 first, then switches the Worker.
5. Run the smoke test when this run deployed, or when the previous attempt failed.

### The production jobs

`production-plan` runs after the staging job succeeded in the same run. It applies the two guards and plans. With no changes, the run ends.

`production` runs only when that plan has changes.

1. Wait for a maintainer to approve.
2. Take the `cloud-production` concurrency group.
3. Log the time, so a D1 restore has a point to return to.
4. Plan again and deploy the commit of this run.
5. Run the production check.

A newer pending approval replaces an older one. While production is behind and nobody approves, each merge asks again.

### Two guards on every stage

- **No older commit.** Read the newest deployment attempt for the environment from GitHub, whatever its status. Stop when this run's commit is not that commit or a descendant of it. The newest success is the wrong reference: a deploy can go live and then fail its checks, and an older queued run would pass.
- **A failure halts the stage.** When the newest attempt failed, a run triggered by a push changes nothing on that stage and fails with a message. A person inspects, then re-runs the job or starts the workflow by hand. A half-applied migration must not be sent again by the next unrelated merge.

### Safety in a public repository

- A pull request from a fork gets a read-only token and no secret. No workflow uses `pull_request_target`.
- Deploy secrets live only in the environments.
- Every workflow sets `permissions: contents: read` and pins each action to a commit SHA, as `release.yml` does.
- The Cloudflare tokens carry an expiry date. Cloudflare has no short-lived OIDC exchange for GitHub Actions.

### Token permissions

Each account's token needs Workers Scripts Write, D1 Write and Secrets Store Write. The production token also needs Zone Read and Workers Routes Write on the zone of the custom domain. Secrets Store Write is needed on every run, because Alchemy reads its state credential through a Secrets Store binding.

These names come from the permission catalog in Alchemy's source. Nobody has tested the smallest working set against a live account.

## Checking a deploy

One script holds the sign-in flow: sign up, open the verification link, request a device code, approve it, poll for the token, call `/v1/me`, and reset the password. Two harnesses run it.

- **The local test** runs it against the Worker in the local Workers runtime and intercepts Resend. It exists today as `infra/cloud/device.test.ts`.
- **The staging smoke test** runs it against the deployed staging Worker. It signs up with a Resend test address, which Resend accepts without delivering, and reads the verification link back through Resend's API.

The production check has two parts.

- **Probes.** `GET /v1/health`, both pages, and a 401 from `/v1/me` with no token.
- **A canary sign-in.** One account that a maintainer creates once, by hand. The check signs in as it, calls `/v1/me`, and signs out. The probes alone pass while every signed-in user gets a 401, which a reviewer showed with a schema the Worker could not read.

The Worker gets no test-only route in either stage.

Staging must not email real people. The Worker's sender refuses any recipient that is not a Resend test address when the stage is `staging`. Staging uses its own Resend key, limited to a staging sending subdomain, so CI cannot read production mail.

## Changing the database

Old desktop installs keep calling the Worker for months. Alchemy applies a migration before it switches the Worker, so for a moment the old Worker runs on the new schema. Four rules follow.

1. **A deploy may only add.** A new table, a new nullable column, a new index, a new optional field in `/v1`. The previous Worker and every shipped desktop must keep working.
2. **A migration ships alone.** It goes in its own commit and reaches production before the code that needs it. A revert of the code then never touches a migration.
3. **A removal takes two production deploys.** First ship code that no longer reads or writes the column, and let it reach production. Drop the column in a later deploy. Never roll back past the first one.
4. **Never edit, delete or revert a migration that has been applied.** Alchemy compares the applied history with the files and refuses to deploy when one is missing or changed. The stage stays stuck until the file is back. To undo a migration, write a new one.

A migration that fails on D1 through Alchemy is not guaranteed to roll back, because Alchemy sends it as one multi-statement query, not as a transaction. The local D1 did roll back in a test. Remote D1 is untested. This is the case the halt guard exists for.

## Going back

| Problem                                | Way back                                                                                                                                                                                                                   |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bad code                               | Revert the code commit on `main`. The pipeline deploys the revert to staging, then to production after approval. In an emergency, roll back to the previous Worker version in the Cloudflare dashboard first, then revert. |
| Bad migration                          | Write a new migration that repairs it. Never revert the commit.                                                                                                                                                            |
| Damaged data                           | Restore D1 to a point in time. The restore works in place and discards every write after that point, so freeze sign-ups first.                                                                                             |
| A change made by hand in the dashboard | Alchemy does not see it. Run the workflow by hand with `force` to put the declared state back.                                                                                                                             |

A Worker rollback restores code, bindings and secrets. It does not undo a migration. Rules 1 and 2 are what keep a rollback possible.

## What was measured

Two reviewers ran these against the code at commit `b2741a2`, with Alchemy's local providers. Nothing touched Cloudflare.

| Claim                                                                        | Result                                                                                                                                                                           |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two clean builds of one commit give the same bundle                          | Held. Identical hashes for all seven files, from two clean clones                                                                                                                |
| A stack can refuse an unknown stage and set an explicit Worker name          | Held                                                                                                                                                                             |
| An unchanged D1 plans as no change, and an added migration plans as a change | Held                                                                                                                                                                             |
| Alchemy applies migrations before it switches the Worker                     | Held. A failing migration left the Worker untouched                                                                                                                              |
| Reverting a commit that added a migration                                    | Fails. Alchemy printed "Applied migration history does not match the local files"                                                                                                |
| The Worker starts under `alchemy dev`                                        | Fails today. The compatibility date `2026-12-08` is newer than the runtime Alchemy 2.0.0-beta.88 ships, which stops at `2026-11-24`. Alchemy still reports the deploy as applied |
| An unchanged Worker plans as no change, locally                              | Cannot be shown. Alchemy's local Worker provider plans an update in every new process                                                                                            |

Still unproven, because each needs a live account:

- That the Cloudflare Worker provider plans no change for an unchanged Worker. This is the core of "does not redeploy".
- Whether remote D1 rolls back a migration that fails halfway.
- The smallest set of token permissions.
- That Resend's API returns the body of a message sent to a test address.

## Order of work

Each step ends in a check that can run.

1. **Prepare the stack.** Use `Cloudflare.state()` for deployed stages, add the stage guard and the explicit names, and write the plan script. Set the compatibility date to one that every local runtime supports.
2. **Test through the deploy bundle.** Run the device-flow test through `alchemy dev`. The test must call `/v1/health` itself, because Alchemy reports success even when the Worker did not start.
3. **Add `ci.yml`.** A pull request shows the check.
4. **Create staging.** A maintainer creates the staging Cloudflare account, its token and the `staging` environment. The first run deploys. A second run of the same commit must report no changes. That second run is the first real proof for "does not redeploy".
5. **Add the staging smoke test.** Confirm what Resend's API returns for a test address.
6. **Harden for production.** Rate limits stored in D1, Turnstile on sign-up and on the routes that send email, and a 10 minute device code. [Before the first deploy](cloud.md#before-the-first-deploy) lists them.
7. **Create production.** The paid account, the custom domain, the verified Resend domain, the canary account, and the two production environments. The first plan reports changes, so the first deploy goes through the approval.

Pull request previews wait. Each one needs its own database, state, hostname and cleanup. Shared staging covers the need until two people work on the Worker at once.

## Decided

The owner decided these on 14 December 2026.

- **Two Cloudflare accounts.** One for staging and one for production.
- **Production is planned on every merge.** The production credentials are used without an approval. The stricter alternative kept them behind the approval and decided "is production behind?" from two git tags that the pipeline moves. It was turned down because it adds a second record of what is deployed, with its own rules for a failed deploy, a rotated secret and the first deploy.
- **A maintainer may approve their own production deploy.**

## Open decisions

- **The production domain.** `api.<domain>` needs a zone in the production account. Nothing before step 7 needs it.
- **Checks on the rest of the repository.** `ci.yml` as designed checks the whole repository for format, lint and types, and tests the cloud package only. The desktop and server tests run only at release today, on Windows.
