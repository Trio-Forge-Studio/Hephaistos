# Deploying the cloud Worker and the website

This document explains how the Worker in `apps/cloud` reaches Cloudflare, how staging protects production, and how the pipeline avoids a deploy that would change nothing. [Cloud backend and paid features](cloud.md) describes the Worker itself. [The website](#the-website) covers the site in `apps/web`, which deploys to the same Cloudflare accounts and GitHub environments through its own workflow.

The code is written: the stack, the deploy script, the guard, the two workflows and the smoke test. Both Cloudflare accounts exist, each with its state store, and the GitHub environments hold their credentials. Staging is deployed and its smoke check passes. Production was first deployed on 17 December 2026 (UTC) and serves `https://api.rofoundry.com`. Its smoke check has not passed, because production has no smoke account yet. Email has two providers, Resend on staging and Cloudflare Email Sending on production, and only Resend has sent. [Order of work](#order-of-work) says which steps are done. [What was measured](#what-was-measured) lists what held and what is still unproven.

## The shape

```mermaid
flowchart LR
  PR[Pull request] --> CI[ci.yml: check and test, no secrets]
  M[Run by hand on main] --> V[check and test]
  V --> SP[Plan staging]
  SP -- changes --> SD[Deploy staging, then smoke test]
  SP -- no changes --> PP
  SD --> PP[Plan production]
  PP -- no changes --> X[Stop. Nothing is uploaded, nobody is asked]
  PP -- changes --> PD[Deploy production, then check sign-in]
```

- A pull request runs the checks and gets no secret.
- A run on `main` plans staging, then plans production. A stage whose plan finds no change is left alone. The workflow has no push trigger yet, so a maintainer starts every run by hand. Step 3 of [Order of work](#order-of-work) says when to add one.
- Production is planned only after staging is deployed and healthy at the same commit.
- Nobody approves a production deploy. A healthy staging deploy at the same commit is the gate, and a plan that finds no change deploys nothing.

## How the pipeline knows that nothing changed

Alchemy already knows. It stores, per stage, a SHA-256 of the Worker bundle, of the Worker settings and bindings, and of each migration file. On the next deploy it compares and does nothing when they match. It does not upload the Worker again and it sends no migration query. The source is `Workers/WorkerProvider.ts` and `D1/Database.ts` in `@alchemy.run/cloudflare` 2.0.0-beta.88.

The pipeline asks Alchemy the same question before it acts. `Alchemist.plan` builds the plan and `Alchemist.hasChanges` returns one boolean. The `alchemy` CLI uses that same predicate to decide whether to ask for confirmation. The CLI has no exit code for "no changes", so `apps/cloud/scripts/deploy.ts` calls the two functions and writes `changed=true` or `changed=false` for the workflow.

Every question of the form "is this stage behind?" has this one answer. The design keeps no record of its own.

| Option                                                     | Why not                                                                                                                                                                                           |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `on.push.paths` filters                                    | They miss a deploy that failed and never landed. The next merge that touches other files would skip the Worker, and the stage would stay behind.                                                  |
| A hash of the deploy inputs, compared with a stored marker | It is a second record of what is deployed, next to Alchemy's state. Two records can disagree.                                                                                                     |
| "Production runs when staging changed"                     | It forgets. After a failed production deploy, staging no longer changes, so production would wait for the next unrelated Worker change. A reviewer modelled four such cases.                      |
| Plan each stage on every merge to `main`                   | **Chosen.** It is exact, and a stage that fell behind for any reason shows up as "changes" on the next run. It costs one install and two bundle builds per merge, a few minutes on a free runner. |

Three consequences follow from using Alchemy's own hash.

- **Do not bind the commit SHA into the Worker.** A binding that changes on every commit changes the settings hash, and every merge would deploy. GitHub's deployment record for the environment holds the commit instead.
- **A secret rotation deploys by itself.** The settings hash covers binding values. Change the secret in GitHub and run the workflow by hand. The plan reports a change.
- **The bundle must be deterministic.** It is. Two clean checkouts of one commit produced the same hash for all seven bundle files.

## Staging and production

### Two Cloudflare accounts

Staging and production each get a Cloudflare account. Cloudflare recommends this split in its infrastructure guidance.

The reason is the token. A Cloudflare API token can be limited to one Worker, but D1 permission covers every database in the account. In one account, the staging token could read the production database, which holds emails and password hashes. The staging token is also the one a developer will use for a personal stage.

Each account has its own Alchemy state store, which `Cloudflare.state()` reads. A deploy to one account cannot read or write the other's state.

A maintainer creates the store once per account. Alchemy refuses to create a missing store from CI. In `apps/cloud`, with `CI=true`, `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` set for that account, run:

```sh
vp exec alchemy state bootstrap --backend cloudflare --no-input
```

|                    | Staging                                           | Production                          |
| ------------------ | ------------------------------------------------- | ----------------------------------- |
| Cloudflare account | Its own, Workers Free                             | Its own, Workers Paid at $5 a month |
| Alchemy stage      | `staging`                                         | `prod`                              |
| Hostname           | `rofoundry-cloud-staging.<subdomain>.workers.dev` | `api.<domain>`, a custom domain     |
| D1 restore window  | 7 days                                            | 30 days                             |
| Axiom traces       | `rofoundry-traces-staging`, 7 days                | `rofoundry-traces-prod`, 30 days    |
| Axiom monitors     | None                                              | Three, with optional notifications  |
| Email              | Resend, from its shared test sender               | Cloudflare Email Sending            |
| Data               | Throwaway accounts. Never a copy of production    | Real accounts                       |

### Axiom

Alchemy creates one `otel:traces:v1` dataset per deployed stage and one token that can only ingest into that dataset. It binds the dataset's OTLP endpoint as `AXIOM_TRACES_URL`, its name as `AXIOM_TRACES_DATASET` and the token as the Worker secret `AXIOM_INGEST_TOKEN`. Personal stages create no Axiom resources.

The GitHub environments hold separate management credentials. Alchemy needs to manage datasets and API tokens and grant ingest access to new datasets. **The staging management token can read production spans.** The stages share an Axiom organization and Axiom cannot scope dataset creation by name. Keep the management tokens out of the Worker.

Workers Logs samples 1% of requests. Invocation logs are off because they would record the full request URL, including verification and password reset tokens.

### Alerts

Production uses all three Axiom monitor slots. Its management token also needs permission to manage monitors. Set the same optional `AXIOM_NOTIFIER_ID` in both production environments. With no ID, alerts remain visible in Axiom so you can inspect them before enabling notifications.

Every minute, each monitor checks the last five minutes of server spans in `rofoundry-traces-prod`. The overlap allows for late spans. One failure triggers an alert even at low traffic. No traffic is normal, so these checks cannot detect a stopped exporter.

Axiom checks a monitor's query against the fields its dataset already holds, and a new dataset holds none. The first deploy of a stage with monitors therefore fails at apply with `invalid field`, after the Worker is live. Send one request to the Worker and deploy again. Production needed that second pass.

| Alert                   | What happened and where to look first                                                                                                                                                         |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Worker errors           | A request outside the next two rows returned 500 or higher. One request may be the only report of a broken route. Group failing spans by `attributes.http.route` and check the latest deploy. |
| Email sends failing     | A 502 on sign-up, verification resend or password reset can block one user. Check Cloudflare Email Sending for a rejected send.                                                               |
| Telemetry route failing | A 500 or higher on `/v1/telemetry` can lose a whole batch. Check the Worker's export errors and Axiom ingest status.                                                                          |

The three alerts cover separate failures, so one failure raises one alert. The APL and notification delivery have yet to be tested live.

### Hostnames

The two hostnames must not share a registrable domain. A page on `staging.<domain>` can set a cookie for all of `<domain>`, and production would receive it. `workers.dev` is on the public suffix list, so the staging account's `workers.dev` subdomain is its own registrable domain. Staging therefore needs no second domain for its hostname. It does need one to send email.

Each stage's `SITE_URL` must point at a site on the same registrable domain as its `BASE_URL`. Production uses `https://rofoundry.com` and `https://api.rofoundry.com`, respectively.

The Worker names are explicit, not generated, so `BASE_URL` is known before the first deploy.

A deployed stage whose `BASE_URL` is an HTTPS host outside `workers.dev` gets that host as the Worker's custom domain. The zone must already be in the stage's Cloudflare account. Production's host is `api.rofoundry.com`. Release builds carry that address since `v0.4.1-canary.20261217.2`, so a different host would strand installed builds until they update.

### Email

`apps/cloud/src/email.ts` has one `sendEmail` function and one small function per provider. The environment variable `EMAIL_PROVIDER` picks the provider, and the stack refuses any other value. A failed send fails the request with a 502. A new provider is one function there and one branch in the stack.

| Provider     | Used on    | What the stack binds                                              |
| ------------ | ---------- | ----------------------------------------------------------------- |
| `cloudflare` | Production | A `send_email` binding named `EMAIL`. The Worker holds no API key |
| `resend`     | Staging    | The secret `RESEND_API_KEY`. The Worker calls Resend's HTTP API   |

- **Why two.** Cloudflare sends only from a domain that is onboarded in the same account, and `rofoundry.com` is in the production account. Cloudflare's docs name "owned by another account" as a refusal. Staging has no domain, and Resend can send without one.
- **Staging sends from `onboarding@resend.dev`.** With no verified domain, Resend delivers only to the address of the account's owner and to its test addresses. This is what keeps staging from emailing real people. The Worker has no guard of its own, so a domain verified in the staging Resend account removes the limit.
- **Production is on Workers Paid.** It may send to anyone. 3,000 emails a month are included, then $0.35 per 1,000.
- **Staging does not test production's provider.** Creating the production smoke account tests Cloudflare Email Sending.
- **A personal `dev_` stage sends nothing.** Alchemy's local runtime writes each message to a file.

### Payments

`STRIPE_API_KEY` decides whether a stage sells. With the secret set, the stack declares three Stripe objects in that key's account and binds their ids and the key to the Worker. Without it, the stack declares nothing, and the Worker answers that purchases are not open.

| Object                              | What the stack sets                                                                                                           |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `Stripe.Product("LifetimeProduct")` | Tax code `txcd_10202000`, downloadable software for personal use                                                              |
| `Stripe.Price("LifetimePrice")`     | `lifetimePrice` from `packages/contracts`: €119.99 and US$129.99, both VAT-inclusive                                          |
| `Stripe.WebhookEndpoint("Billing")` | `BASE_URL` + `/v1/stripe/webhook`, the events in `stripeEvents`, the SDK's API version. Its signing secret goes to the Worker |

- **Staging uses the Rofoundry sandbox.** Production stays closed until the live account is activated. Its key then goes in `production-plan` and `production`.
- **Changing an amount replaces the price.** Stripe cannot edit a price, so the deploy creates a new one and the Worker gets the new id.
- **Removing the key from a stage that sold does not clean up.** The deploy would need the key to delete the objects. Archive them in the Dashboard instead.
- **The Worker uses the same key.** Stripe has no API to create a restricted key. A restricted key made in the Dashboard can replace it later.
- **A personal `dev_` stage sells nothing.** `billing.test.ts` and the site's `smoke:auth` cover purchases against a fake Stripe.

### Downloads

Production declares the R2 bucket `rofoundry-downloads-prod` with the custom domain `download.rofoundry.com`. It serves the Windows installers, the update feeds `win/latest.yml` and `win/canary.yml`, and the story renderer archive under `tools/`. Every release build carries that address, so updates keep working when the repository goes private. Staging declares no bucket. [Windows releases](spec.md#windows-releases) describes what the release workflow writes.

- **The bucket is retained.** Removing it from the stack leaves it and its files in place, because installed builds would stop updating. Delete it in the dashboard if that is ever intended.
- **R2 must be enabled in the production account.** Cloudflare asks for it once in the dashboard, even within the free tier.
- **The release workflow writes with its own key.** It uses the S3 API with an R2 token for this bucket only, held in the `downloads` environment. The deploy token cannot write objects to the bucket, and the release key cannot change the stack.
- **Old canaries are pruned.** After each release reads its files back, the workflow deletes the installers and blockmaps of every canary but the newest 20. It never deletes a stable installer. An install more than 20 canaries behind still updates, but downloads the whole installer, because the update needs its own version's blockmap to fetch only the changed blocks. No R2 lifecycle rule does this. An age rule would also delete the canary that `canary.yml` still names after a long pause. A failed prune leaves a warning on the run and does not fail the release.
- **What it costs.** R2 charges for storage, not for downloads. Twenty canaries and the stable installers are a few GB, under ten cents a month.

### What a stage may be

`alchemy.run.ts` reads the stage and fails for any name that is not `staging`, `prod`, a pull request's `pr-<number>` or a personal `dev_` stage. With no `--stage` flag Alchemy picks `live_<user>`, so the guard also stops an accidental deploy from a laptop.

A `dev_` stage never reaches Cloudflare. The deploy script runs it with Alchemy's local providers and keeps its state in memory.

The stage name is not a workflow argument. Each GitHub environment sets `ALCHEMY_STAGE` next to its own credentials, and the deploy script reads only that variable. A job cannot combine the `prod` stage with the staging account. The one exception is the `preview` environment. It holds the staging account's credentials, and its workflow names the stage after the pull request. See [Pull request previews](#pull-request-previews).

`alchemy destroy` skips the stack program, so the guard in `alchemy.run.ts` does not cover it. The deploy script has no destroy command. Only `scripts/destroy-preview.ts` destroys, and it refuses any stage that is not `pr-<number>`.

## The workflows

| File               | Runs on                                                | Jobs                                                                                          | Secrets                    |
| ------------------ | ------------------------------------------------------ | --------------------------------------------------------------------------------------------- | -------------------------- |
| `ci.yml`           | Every pull request, and called by `cloud-deploy.yml`   | `vp run check`, `vp run @rofoundry/cloud#test` and `vp run smoke:auth` on `ubuntu-24.04`      | None                       |
| `cloud-deploy.yml` | By hand on `main` only. It has no push trigger yet     | `verify`, `staging`, `production-plan`, `production`                                          | Three environments         |
| `web-deploy.yml`   | Every push to `main` that touches the site, or by hand | `staging`, then `production`. See [The website](#the-website)                                 | `staging` and `production` |
| `preview.yml`      | A pull request labeled `preview`                       | `deploy` on each push, `remove` on close. See [Pull request previews](#pull-request-previews) | `preview`                  |
| `release.yml`      | Every half hour, or by hand with `canary` or `stable`  | `prepare` on Linux, then the Windows installer. See [the spec](spec.md)                       | `downloads`                |

`ci.yml` has no path filter. A filtered workflow that does not run leaves a required check pending forever. It also rejects a pull request that edits or deletes a file under `apps/cloud/drizzle` that exists on `main`.

| Command in `apps/cloud`                     | What it does                                                                      |
| ------------------------------------------- | --------------------------------------------------------------------------------- |
| `node scripts/deploy.ts plan`               | Plans the stage in `ALCHEMY_STAGE` and writes `changed` for the workflow          |
| `node scripts/deploy.ts apply [--force]`    | Plans, then deploys when the plan has changes or `--force` is given               |
| `node scripts/guard.ts staging\|production` | Applies the two guards below from GitHub's deployment records                     |
| `node scripts/smoke.ts`                     | Checks the deployed Worker at `BASE_URL`. [Checking a deploy](#checking-a-deploy) |

### GitHub environments

| Environment       | Holds                                                     |
| ----------------- | --------------------------------------------------------- |
| `staging`         | The staging account's token and the staging secrets       |
| `production-plan` | The production account's token and the production secrets |
| `production`      | The same values as `production-plan`                      |

All three accept the `main` branch only. None has a required reviewer. The owner removed the last one, on `production`, on 17 December 2026. The release workflow uses a fourth, `downloads`, with the `main` branch only. It holds `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`, all secrets. Create the key in the production account under R2, Manage API tokens, with Object Read & Write on `rofoundry-downloads-prod` only.

| Name                    | Kind     | Where                                                                      |
| ----------------------- | -------- | -------------------------------------------------------------------------- |
| `ALCHEMY_STAGE`         | Variable | All three. `staging` or `prod`                                             |
| `AXIOM_TOKEN`           | Secret   | All three. Axiom management token                                          |
| `AXIOM_ORG_ID`          | Secret   | All three when using a personal access token. Leave unset for an API token |
| `AXIOM_NOTIFIER_ID`     | Variable | Optional. Same Axiom notifier ID in `production-plan` and `production`     |
| `CLOUDFLARE_ACCOUNT_ID` | Secret   | All three                                                                  |
| `BASE_URL`              | Variable | All three. The origin, with no path                                        |
| `SITE_URL`              | Variable | All three. The site origin, with no path or trailing slash                 |
| `EMAIL_FROM`            | Variable | All three                                                                  |
| `EMAIL_PROVIDER`        | Variable | All three. `resend` or `cloudflare`                                        |
| `RESEND_API_KEY`        | Secret   | `staging`                                                                  |
| `STRIPE_API_KEY`        | Secret   | `staging` for now. A sandbox key. Production gets a live key at launch     |
| `CLOUDFLARE_API_TOKEN`  | Secret   | All three                                                                  |
| `BETTER_AUTH_SECRET`    | Secret   | All three                                                                  |
| `SMOKE_EMAIL`           | Secret   | `staging` and `production`                                                 |
| `SMOKE_PASSWORD`        | Secret   | `staging` and `production`                                                 |

GitHub prints every variable in the run log, and this repository's logs are public. The account ID and the smoke account's address are secrets for that reason, so GitHub masks them.

The plan needs the production secrets, because the settings hash covers them and the state store needs the token. So the production secrets are used on every run, and nothing hides them from code on `main`. [Decided](#decided) names the stricter alternative that was turned down.

### The staging job

1. Take the `cloud-staging` concurrency group. A running deploy is never cancelled.
2. Apply the two guards below.
3. Plan.
4. When the plan has changes, deploy. Alchemy applies the migrations to D1 first, then switches the Worker.
5. Run the smoke test when this run deployed, or when the previous attempt failed.

### The production jobs

`production-plan` runs after the staging job succeeded in the same run. It applies the two guards and plans. With no changes, the run ends.

`production` runs when that plan has changes, when the previous production attempt failed, or when a person started the workflow with `force`.

1. Take the `cloud-production` concurrency group.
2. Log the time, so a D1 restore has a point to return to.
3. Plan again and deploy the commit of this run.
4. Run the smoke check.

A run waiting for the group runs after the deploy in progress. The guard stops it when a newer commit has an attempt.

### Two guards on every stage

- **No older commit.** Read the deployment attempts for the environment from GitHub, from the newest back to the last success, whatever their status. Stop when this run's commit is not the commit of each attempt or a descendant of it. The last success alone is the wrong reference: a deploy can go live and then fail its checks, and an older queued run would pass.
- **A failure halts the stage.** When an attempt since the last success failed, the first attempt of a run triggered by a push changes nothing on that stage and fails with a message. A person inspects, then re-runs the job or starts the workflow by hand. A half-applied migration must not be sent again by the next unrelated merge.

The guard treats a status it does not know as a failure. Both production jobs guard the `production` environment.

### Safety in a public repository

- A pull request from a fork gets a read-only token and no secret. No workflow uses `pull_request_target`.
- A preview runs the pull request's own code with the staging account's token. It runs only for a branch of this repository, and only someone with triage access can add the `preview` label.
- Deploy secrets live only in the environments.
- Every workflow pins each action to a commit SHA. `ci.yml`, `cloud-deploy.yml` and `web-deploy.yml` set `permissions: contents: read`, and the cloud deploy jobs add `deployments: read` for the guard. `release.yml` grants `contents: read` to the job that picks the version, `contents: write` to its Windows job to publish a release, and to its stable bump job to commit the next version to `main`.
- The Cloudflare tokens carry an expiry date. Cloudflare has no short-lived OIDC exchange for GitHub Actions.

### Token permissions

The Cloudflare API tokens for both staging and production need **Turnstile Sites Write**. Alchemy creates a managed widget for the hostname in `SITE_URL`. It binds `TURNSTILE_SECRET_KEY` as a Worker secret and `TURNSTILE_SITE_KEY` as a plain variable.

Each account's token needs Workers Admin, D1 Write and Secrets Store Write. The production token also needs Zone Read and Workers Routes Write on the zone of the custom domain, and Workers R2 Storage Write for the downloads bucket and its domain. Nobody has deployed the bucket with these permissions yet. Secrets Store Write is needed on every run, because Alchemy reads its state credential through a Secrets Store binding.

Create each token in its own account, under Account settings, Access management, Account API tokens. An account token belongs to the account and cannot reach another one.

Workers Admin is the new name of Workers Scripts Write, which Cloudflare is replacing. Workers Editor is not enough, because it cannot create a Worker, and the first deploy creates two. The dashboard shows Write as Edit.

These names come from the permission catalog in Alchemy's source and from Cloudflare's [Workers roles](https://developers.cloudflare.com/workers/authorization/workers/) page. On 15 December 2026 account tokens with these three permissions created both state stores and planned the `staging` stage. Nobody has tested a deploy with them, or a smaller set.

## The website

The site in `apps/web` is static. Wrangler publishes `apps/web/dist/client` to one of two Workers that `apps/web/wrangler.jsonc` declares. It uses no Alchemy state, no plan and no guard, so every run builds and publishes.

| Stage      | Worker                  | Address                                                                 |
| ---------- | ----------------------- | ----------------------------------------------------------------------- |
| Staging    | `rofoundry-web-staging` | `https://rofoundry-web-staging.hephaistos-staging.workers.dev`          |
| Production | `rofoundry-web`         | `https://rofoundry.com` and `https://www.rofoundry.com`, custom domains |

**Deploy website** (`web-deploy.yml`) runs on every push to `main` that changes a file the site build reads: `apps/web`, the desktop renderer files it imports, the lockfile and the root configuration. Run it by hand from `main` for a change those paths miss.

1. The `staging` job builds and smoke-tests the site with the staging `BASE_URL` as `VITE_CLOUD_ORIGIN`. It publishes to staging and compares `/` and `/sign-in` at `SITE_URL` with the build.
2. The `production` job starts when staging passed. It rebuilds the same commit with the production `BASE_URL`, because the build embeds the cloud origin, and smoke-tests it again. It then publishes to `rofoundry.com` and compares the homepage on both `rofoundry.com` and `www.rofoundry.com` with the build.

Each job holds its own concurrency group, so a newer merge replaces an older run still waiting for its turn. A run never cancels a deploy in progress. To keep a change off production, cancel the run before staging passes.

The jobs use the `staging` and `production` [GitHub environments](#github-environments) and read `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `BASE_URL` and `SITE_URL` from them. Both jobs use `deployment: false`, so the site never adds a record to the deployment history that the cloud guards read.

## Pull request previews

Label a pull request `preview` to try it before it merges. [Preview](../.github/workflows/preview.yml) deploys it in the staging account, and redeploys on every push while the label stays.

| Part   | What it is                                                                                                                                           | Address                                                                    |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Worker | Alchemy stage `pr-<number>`: its own Worker, its own D1 database with every migration, test Turnstile keys, no traces and no payments                | `https://rofoundry-cloud-pr-<number>.hephaistos-staging.workers.dev`       |
| Site   | Cloudflare [Worker Preview](https://developers.cloudflare.com/workers/previews/) `pr-<number>` of `rofoundry-web-staging`, built against that Worker | `https://pr-<number>-rofoundry-web-staging.hephaistos-staging.workers.dev` |

The Worker trusts only the site preview as `SITE_URL`, so sign-in and the device flow work across the pair. Its database starts empty. Its email goes through the staging Resend account, which delivers only to the account owner. A comment on the pull request gives both addresses.

Closing the pull request or removing the label deletes the site preview and destroys the stage, database included. A preview does not touch the staging Worker, its database or its deployment history.

A site preview needs `preview_urls: true` on `rofoundry-web-staging`. Without it, `wrangler preview` uploads the preview and says it has no active URLs. The same setting also gives each staging site version its own preview address on workers.dev.

A Worker Preview could not stand in for the stage. It shares the D1 database of its Worker, applies no migration, and Alchemy cannot create one.

The `preview` environment accepts any branch and holds:

| Name                    | Kind     | Value                                                                    |
| ----------------------- | -------- | ------------------------------------------------------------------------ |
| `CLOUDFLARE_ACCOUNT_ID` | Secret   | The staging account                                                      |
| `CLOUDFLARE_API_TOKEN`  | Secret   | A staging account token with the [Token permissions](#token-permissions) |
| `BETTER_AUTH_SECRET`    | Secret   | A random value of its own                                                |
| `RESEND_API_KEY`        | Secret   | The staging Resend key                                                   |
| `EMAIL_FROM`            | Variable | `onboarding@resend.dev`                                                  |
| `EMAIL_PROVIDER`        | Variable | `resend`                                                                 |
| `WORKERS_SUBDOMAIN`     | Variable | `hephaistos-staging.workers.dev`                                         |

## Checking a deploy

Two checks cover a deploy. They share their steps in `apps/cloud/flow.ts`.

- **The local test** is `apps/cloud/device.test.ts`. It runs the whole sign-in flow against the Worker in the local Workers runtime: sign up, open the verification link, request a device code, approve it, poll for the token, call `/v1/me`, and reset the password. It runs once per provider. A stand-in for the `EMAIL` binding or for Resend's API hands each message to the test. The Worker it loads is the bundle that Alchemy's deploy bundler writes, with the migrations applied by Alchemy's own runner.
- **The smoke check** is `scripts/smoke.ts`. It runs against a deployed Worker, and it is the same on staging and on production.

The smoke check has four parts.

- **Probes.** `GET /v1/health` and a 401 from `/v1/me` with no token.
- **A sign-in.** The check signs in as the smoke account and calls `/v1/me`. The probes alone pass while every signed-in user gets a 401, which a reviewer showed with a schema the Worker could not read.
- **A device pairing.** The check verifies the device link points to `SITE_URL/device`. The smoke account approves the code. The check polls for the token, calls `/v1/me` with it, and signs that session out.
- **Turnstile.** The check requests a password reset without a token and expects HTTP 400 with `MISSING_RESPONSE`. It sends no email. Use the site to check delivery with a real challenge.

The smoke account is one account per stage that a maintainer creates once, by hand, on the site at `/sign-up`. On staging its address must be the address of the staging Resend account's owner. The first deploy of a stage fails its smoke check, because the smoke account does not exist yet. Create it, set `SMOKE_EMAIL` and `SMOKE_PASSWORD`, and re-run the job.

The smoke check does not read mail. No deployed stage proves that a sign-up sends a verification link that points at `BASE_URL`. The local test proves it for the same bundle, and creating the smoke account proves it once per stage.

The Worker gets no test-only route in either stage.

## Changing the database

Old desktop installs keep calling the Worker for months. Alchemy applies a migration before it switches the Worker, so for a moment the old Worker runs on the new schema. Four rules follow.

1. **A deploy may only add.** A new table, a new nullable column, a new index, a new optional field in `/v1`. The previous Worker and every shipped desktop must keep working.
2. **A migration ships alone.** It goes in its own commit and reaches production before the code that needs it. A revert of the code then never touches a migration.
3. **A removal takes two production deploys.** First ship code that no longer reads or writes the column, and let it reach production. Drop the column in a later deploy. Never roll back past the first one.
4. **Never edit, delete or revert a migration that has been applied.** Alchemy compares the applied history with the files and refuses to deploy when one is missing or changed. The stage stays stuck until the file is back. To undo a migration, write a new one.

A migration that fails on D1 through Alchemy is not guaranteed to roll back, because Alchemy sends it as one multi-statement query, not as a transaction. The local D1 did roll back in a test. Remote D1 is untested. This is the case the halt guard exists for.

## Going back

| Problem                                | Way back                                                                                                                                                                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Bad code                               | Revert the code commit on `main` and run Deploy cloud by hand. It deploys the revert to staging, then to production. In an emergency, roll back to the previous Worker version in the Cloudflare dashboard first, then revert. |
| Bad migration                          | Write a new migration that repairs it. Never revert the commit.                                                                                                                                                                |
| Damaged data                           | Restore D1 to a point in time. The restore works in place and discards every write after that point, so freeze sign-ups first.                                                                                                 |
| A change made by hand in the dashboard | Alchemy does not see it. Run the workflow by hand with `force` to put the declared state back.                                                                                                                                 |

A Worker rollback restores code, bindings and secrets. It does not undo a migration. Rules 1 and 2 are what keep a rollback possible.

## What was measured

Two reviewers ran these against the code at commit `b2741a2`, with Alchemy's local providers. Nothing touched Cloudflare.

| Claim                                                                        | Result                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two clean builds of one commit give the same bundle                          | Held. Identical hashes for all seven files, from two clean clones                                                                                                                                                       |
| A stack can refuse an unknown stage and set an explicit Worker name          | Held                                                                                                                                                                                                                    |
| An unchanged D1 plans as no change, and an added migration plans as a change | Held                                                                                                                                                                                                                    |
| Alchemy applies migrations before it switches the Worker                     | Held. A failing migration left the Worker untouched                                                                                                                                                                     |
| Reverting a commit that added a migration                                    | Fails. Alchemy printed "Applied migration history does not match the local files"                                                                                                                                       |
| The Worker starts under `alchemy dev`                                        | Failed, now fixed. The compatibility date `2026-12-08` was newer than the runtime Alchemy 2.0.0-beta.88 ships, which stops at `2026-11-24`. The date is now `2026-11-24`. Alchemy reported the failed deploy as applied |
| An unchanged Worker plans as no change, locally                              | Cannot be shown. Alchemy's local Worker provider plans an update in every new process                                                                                                                                   |

Two runs of `cloud-deploy.yml` against the staging account on 16 December 2026 settled these. Both ran before the stack declared any Axiom resource, so the next run reports changes.

| Claim                                                                  | Result                                                                                                                                   |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| The token permissions are enough for a deploy                          | Held. The first run created the Worker and the database and applied the migration                                                        |
| The Cloudflare Worker provider plans no change for an unchanged Worker | Held. The second run was a later commit with the same Worker, and it printed `Cloud apply: no changes`                                   |
| The guard lets a hand-started run pass after a failed attempt          | Held. The first run failed its smoke check, and the second ran the smoke check for that reason                                           |
| Resend, with no verified domain, sends only to the account owner       | Held. It answered 403 for another address, with "You can only send testing emails to your own email address", and delivered to the owner |
| The smoke check passes against the deployed Worker                     | Held on staging, with the smoke account                                                                                                  |

Still unproven, because each needs a live account:

- That an unchanged Worker plans no change when the commit is also the same. The second run was a different commit.
- That Alchemy creates each Axiom dataset and ingest token, applies retention and configures Workers Logs. Query the stage's dataset for the smoke check's `rofoundry-cloud` spans, then repeat the plan at the same commit and check for no changes.
- Whether remote D1 rolls back a migration that fails halfway.
- That a Worker with a `send_email` binding deploys with the token permissions above.
- That Cloudflare accepts a send from the production Worker.
- The two production jobs. `production-plan` has only failed, for lack of configuration.

## Order of work

Each step ends in a check that can run.

1. **Prepare the stack.** Done. `Cloudflare.state()` for deployed stages, the stage guard, the explicit names, the deploy script, and a compatibility date that every local runtime supports.
2. **Test through the deploy bundle.** Done. The device-flow test loads the bundle from Alchemy's deploy bundler into the local Workers runtime, not through `alchemy dev`, which reports success even when the Worker did not start.
3. **Add the workflows.** Done. `ci.yml` runs on every pull request. `cloud-deploy.yml` runs only by hand for now. With a push trigger, every merge to `main` would fail at `production-plan` until production is configured. Add `push` on `main` to the workflow after step 7.
4. **Create staging.** Done. The first run deployed, and the second reported no changes.
5. **Run the smoke check on staging.** Done. It passes with the staging smoke account, and Resend delivers its email.
6. **Harden for production.** Store [rate limits](cloud.md#before-launch) in D1.
7. **Create production.** The paid account, its state store, the custom domain, the sending domain, the smoke account, and the two production environments. The first plan reported changes, so the first deploy went through the approval that production had then. Deployed on 17 December 2026 (UTC), without the smoke account. Until `SMOKE_EMAIL` and `SMOKE_PASSWORD` are set in `production`, its job fails at the smoke step after a successful apply.

8. **Pull request previews.** A labeled pull request gets its own stage and site preview. See [Pull request previews](#pull-request-previews).

## Decided

The owner decided these on 14 December 2026.

- **Two Cloudflare accounts.** One for staging and one for production.
- **Production is planned on every merge.** The production credentials are used without an approval. The stricter alternative kept them behind the approval and decided "is production behind?" from two git tags that the pipeline moves. It was turned down because it adds a second record of what is deployed, with its own rules for a failed deploy, a rotated secret and the first deploy.

The owner decided this on 17 December 2026.

- **No approval before production.** A production deploy waited for one required reviewer, who was the owner, so it added a click and no second opinion. The cloud and the site now promote when staging passes. The guards, the staging smoke test and the rules for migrations stay.

The owner decided this on 16 December 2026.

- **Email providers behind one interface.** Production sends through Cloudflare Email Sending on Workers Paid. Staging sends through Resend, because Cloudflare refuses a sender domain that another account owns and staging has no domain. The owner first chose Cloudflare on both stages the same day, then changed it for that reason.
- **The smoke check uses one existing account on both stages.** The first staging smoke test signed up with a Resend test address and read the link back through Resend's API. Cloudflare has no such read. One check that works with every provider replaced it.

## Open decisions

- **The production sender.** The owner bought `rofoundry.com` on 16 December 2026. The sender address is proposed, not decided.
- **Checks on the rest of the repository.** `ci.yml` checks the whole repository for format, lint and types, and tests the cloud package only. The desktop and server tests run only at release today, on Linux, and the tests that need Windows run on Windows.
