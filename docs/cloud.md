# Cloud backend and paid features

This document records the decisions of 13 and 14 December 2026, what is built, a sketch of the rest of the backend, and feature ideas to return to. Each section says which of the four it is. Only [Built](#built) exists in code. Staging and production run it, and [Deploying the cloud Worker and the website](cloud-deploy.md) says what each stage has proven.

The local hub stays the product. The cloud holds the account, what the account bought, and the features that need a server.

## Decided

- **Price.** The hub is a one-time lifetime purchase. Features that cost money every month are paid addons.
- **Access.** The hub has no free tier. It requires sign-in and a paid license before it does anything.
- **Addon scope.** Some addons are sold per account and some per game. The split per addon is not decided.
- **Order.** The hub comes first. No addon is scheduled until the hub works end to end.
- **Platform.** One Cloudflare Worker, deployed with [Alchemy](https://alchemy.run). TypeScript, D1, Drizzle ORM, Better Auth and Stripe.
- **Tax.** Stripe Managed Payments is the merchant of record. Stripe collects and remits sales tax and VAT for a 3.5% fee on top of the processing fee.
- **Sign-in.** The desktop and a headless host both use the OAuth device authorization flow. `apps/server` asks for a code, opens the browser and polls for a session token. The preload stays as it is.
- **Sign-in method.** Email and password. Cloudflare Email Sending sends the verification and password reset emails in production, and [Resend](https://resend.com) sends them on staging. No Google.

## Built

The API Worker in `apps/cloud` runs locally, on staging and in production. The website in `apps/web` serves the account pages. It builds a static HTML shell for each page and checks the session in the browser.

| Site route         | What it does                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `/sign-up`         | Creates an account and sends a verification email                                                                   |
| `/sign-in`         | Signs in and returns to the requested site page or the account page                                                 |
| `/forgot-password` | Requests a reset link by email                                                                                      |
| `/reset-password`  | Sets a new password with the emailed token                                                                          |
| `/account`         | Shows the name and email. You can edit the name, change the password and sign out. Purchases are not available yet. |
| `/device`          | Checks a desktop code and asks the signed-in user to approve or deny it                                             |

| API route            | What it does                                                                        |
| -------------------- | ----------------------------------------------------------------------------------- |
| `/api/auth/*`        | Better Auth. Email and password, the device authorization flow, and bearer sessions |
| `GET /v1/config`     | Returns the public `turnstileSiteKey` for the site's account forms                  |
| `GET /v1/health`     | Returns `{ "status": "ok" }`                                                        |
| `GET /v1/me`         | Returns the signed-in user. Needs `Authorization: Bearer <token>`                   |
| `POST /v1/telemetry` | Checks a batch of desktop spans and forwards it to Axiom. No sign-in required       |

`packages/contracts/src/cloud.ts` declares health and account routes as an Effect `HttpApi`. The Worker handles [desktop telemetry](#desktop-telemetry) directly in `fetch` so it can limit requests and count bytes before decoding JSON.

- **Schema.** Drizzle owns every table, including the Better Auth tables, in `apps/cloud/src/schema.ts`. Drizzle Kit writes the migrations to `apps/cloud/drizzle`. Run `vp exec drizzle-kit generate --name <name>` in `apps/cloud` after a schema change.
- **Turnstile.** Sign-up, password reset requests and verification resends require a fresh `x-captcha-response` token. Sign-in needs none. The site reads the public key from `GET /v1/config`. The Worker verifies each token with Cloudflare. Local runs use [Cloudflare's test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) and need access to `challenges.cloudflare.com`.
- **Accounts.** A new account must open the emailed verification link before it can sign in. The device client id is `rofoundry-desktop`. The Worker rejects any other. Codes expire after 10 minutes.
- **Email.** `apps/cloud/src/email.ts` sends through the provider that `EMAIL_PROVIDER` names: `cloudflare` uses a `send_email` binding named `EMAIL`, and `resend` calls Resend's HTTP API with `RESEND_API_KEY`. A failed send fails the request with a 502. [Deploying the cloud Worker](cloud-deploy.md#email) says which stage uses which.
- **Configuration.** The Worker reads `BASE_URL`, `SITE_URL`, `BETTER_AUTH_SECRET`, `EMAIL_FROM` and `EMAIL_PROVIDER`. `apps/cloud/.env.example` lists them. Email links open the API at `BASE_URL`. The API redirects to `SITE_URL` after verification or a password reset request. Only that site origin can make credentialed cross-origin requests to `/api/auth/*`. The browser sends the session cookie to the API host. The account routes on `www.rofoundry.com` redirect to `rofoundry.com` so both landing pages use the allowed origin. The site build reads `VITE_CLOUD_ORIGIN` and defaults to `https://api.rofoundry.com`.
- **Tracing.** The Worker exports one `rofoundry-cloud` span per request, except for 4xx responses on the telemetry route. A valid W3C `traceparent` links it to the caller. Spans record the HTTP method, route and status. Auth routes share `/api/auth/*` and unknown paths use `/*` to keep tokens and identifiers out of traces. The Worker flushes through `waitUntil` after handling the request.
- **Trace configuration.** [Alchemy binds a separate Axiom dataset per deployed stage](cloud-deploy.md#axiom). The resource attribute `deployment.environment.name` is `production` on `prod`, `staging` on `staging` and `development` elsewhere. Local export is off by default. To enable it, set `AXIOM_TRACES_URL` to an OTLP HTTP traces endpoint, `AXIOM_TRACES_DATASET` to the dataset name and `AXIOM_INGEST_TOKEN` to its ingest token. Leave the URL unset to disable export.

To run it:

| Command                        | What it does                                                                                                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `vp run @rofoundry/cloud#dev`  | Starts the Worker in the local Workers runtime on a free port, with an empty local D1. It sends no email and prints each email to the console                                                    |
| `vp run @rofoundry/cloud#test` | Runs the device flow against the real Worker code: sign-up, the verification link, the device code, approval and denial, the token, `/v1/me`, and password reset. It needs no Cloudflare account |
| `vp run smoke:auth`            | Builds the site against a temporary local Worker, runs the account and device flows in Chromium, and saves screenshots in `.headless/auth/`                                                      |

Install Chromium with `vp exec playwright-core install chromium --only-shell` in `apps/web` before the first browser check. The local Worker defaults to `SITE_URL=http://127.0.0.1:5173`. To use it manually, set `VITE_CLOUD_ORIGIN` to the origin it prints and open the site on that loopback host.

### Desktop sign-in

**Settings → Account** signs the desktop in and out. The license is not checked yet, so a signed-out hub still works.

1. `apps/server` posts to `/api/auth/device/code` with the client id `rofoundry-desktop`. It opens the verification page in the default browser and returns the code and the page address to the renderer. A headless or smoke run opens no browser, and the page shows the address to open by hand.
2. The server polls `/api/auth/device/token` at the interval the Worker gave and adds 5 seconds on `slow_down`. A dropped connection is retried until the code expires. `access_denied` and `expired_token` end the attempt. Leaving the page or choosing **Cancel** stops the poll.
3. With the token, the server reads `GET /v1/me` and shows the name and email.
4. **Sign out** posts to `/api/auth/sign-out` with the bearer token, then forgets the token, even when the Worker cannot be reached.

The server never writes the token to disk. It asks desktop main over the private parent-child IPC, as it does for the image and audio API keys, and desktop main encrypts it with `safeStorage` under `cloud-session` in the data folder. Each cloud origin has its own slot, so a staging build never sends its token to production. The Linux engine asks through the same channel, and Windows opens the browser for it. On start, a token that `/v1/me` refuses with 401 is removed.

The server reads the cloud origin from `ROFOUNDRY_CLOUD_URL` at build time, like telemetry. A build without it shows that it cannot sign in. To try sign-in locally, start the Worker with `vp run @rofoundry/cloud#dev`, then build with `ROFOUNDRY_CLOUD_URL` set to the origin it prints.

### Desktop telemetry

`POST /v1/telemetry` takes a JSON [TelemetryBatch](../packages/contracts/src/telemetry.ts) with 1 to 512 spans from one desktop runtime. The route does not check the desktop sign-in, so anyone can submit a batch. Cloudflare's rate limit binding counts up to 30 requests per minute per `CF-Connecting-IP`. One local server sends at most 6 batches a minute outside a burst, and a batch over the limit is lost. Requests without that header share a counter.

The Worker builds OTLP JSON from the decoded fields and uses its own ingest token. One resource identifies `rofoundry-main`, `rofoundry-renderer` or `rofoundry-server`, the app version, instance ID, platform and release channel. The channel determines the desktop environment (`production` for stable and canary, `development` for dev). The Worker stage determines the destination dataset. Each span keeps its trace and parent IDs, name, kind, timing and outcome. A failure sets the OTLP error status.

| Response | Meaning                                                                                                  |
| -------- | -------------------------------------------------------------------------------------------------------- |
| 200      | Axiom accepted the upload, or the Worker validated and discarded it because `AXIOM_TRACES_URL` is unset. |
| 400      | Invalid JSON, a schema mismatch including unknown batch or span fields, or a `dev` batch on `prod`.      |
| 413      | The declared or streamed body exceeds 1 MiB (1,048,576 bytes).                                           |
| 429      | The client exceeded the limit. `Retry-After` asks it to wait 60 seconds.                                 |
| 502      | Axiom refused the upload, the connection failed or no response arrived within five seconds.              |

### Before launch

These are known and not done. [Deploying the cloud Worker](cloud-deploy.md) describes staging, production and CI, and the commands that plan, deploy and check a stage.

- **Rate limits.** Better Auth limits requests only when `NODE_ENV` is `production`, and it counts in memory per isolate. Turn the limits on, store the counters in D1, and trust only the `CF-Connecting-IP` header.
- **Concurrent approve and deny.** Better Auth 1.7.30 lets both succeed, and the last write wins. The page disables its buttons during a request. The fix belongs upstream.
- **Sending domain.** Onboard `rofoundry.com` for Email Sending in the production account and set `EMAIL_FROM` to an address on it.

## The Worker (sketch)

t3code's relay is the reference. Its sources are at `infra/relay` in [pingdotgg/t3code](https://github.com/pingdotgg/t3code). Three of its choices carry over.

- **One Worker, one contract.** `/api/auth/*` goes to Better Auth. The hub and Worker share the `/v1` schemas in `packages/contracts`.
- **The Worker is a control plane.** It links machines, issues credentials and stores records. Traffic between a client and a host goes direct. A lifetime buyer must not cost bandwidth for as long as they use the hub.
- **Stages.** `staging` and `prod` deploy from `main`. Each developer has a personal `dev_` stage. A stage per pull request waits until two people work on the Worker at once.

t3code uses Clerk and PlanetScale Postgres. Rofoundry uses Better Auth and D1, so the Worker needs no region pin and no connection pool.

Alchemy declares the Worker and the D1 database, and applies the Drizzle migrations at deploy. Two of its packages are left out on purpose.

- `@alchemy.run/better-auth` creates the Better Auth tables itself. That would give the database a second schema owner next to Drizzle.
- `@alchemy.run/drizzle` requires Drizzle ORM 1.0.0-rc.5 exactly. The repository pins rc.6.

`@alchemy.run/stripe` declares the product, the price and the webhook endpoint. `Stripe.consumeEvents` is not used, because it needs Alchemy's Effect Worker class, and this Worker is a plain module. [Payments](cloud-deploy.md#payments) lists what the stack declares.

### Data

Better Auth owns users, sessions, device codes, organisations, members and invitations. The Worker owns these tables.

| Table         | Holds                                                                                                                                                                                                    |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entitlement` | One row per Checkout. User, product key (`lifetime`), status (`pending`, `active` or `revoked`), Checkout session id, payment intent id. Addons will add an organisation owner, a period end and a game. |
| `stripeEvent` | Processed event ids. A redelivered webhook changes nothing.                                                                                                                                              |
| `game`        | Owner, unique slug, Roblox universe id. The local project stores the id of its cloud game.                                                                                                               |
| `environment` | Owner, host public key, label, last seen, revoked time                                                                                                                                                   |

`game` is the record that the wiki, the Discord link and analytics all attach to. Create it before any of the three.

### Payment

The lifetime license costs €119.99 or US$129.99, VAT included. Stripe Managed Payments is the merchant of record. Checkout shows the US price to American buyers, and Adaptive Pricing converts the euro price for everyone else.

1. The account page calls `POST /v1/purchase` with the session cookie. The Worker refuses another origin and a buyer who already owns the license.
2. The Worker writes a `pending` entitlement, then creates a hosted Checkout session in `payment` mode with `managed_payments` on. The entitlement id is the idempotency key, and it goes in the metadata of both the session and its payment intent.
3. The site sends the buyer to Checkout. Stripe returns them to `/account?purchase=complete`, which polls `GET /v1/purchase` until the license shows.
4. Each webhook event leads to its payment intent. The Worker reads that payment intent, its charge and its disputes from Stripe, and derives the status. It is `active` once paid, and `revoked` after a full refund or a dispute that is open or lost. A won dispute makes it `active` again.

Reading the current state on every event means order does not matter. In a sandbox test, `charge.dispute.created` arrived before `checkout.session.completed`. A Stripe error answers 500, and Stripe delivers the event again. D1 has no interactive transactions, so the handler writes the event id and the entitlement in one batch.

Better Auth's Stripe plugin documents subscriptions only. Do not use it for the lifetime purchase. It supports subscriptions owned by an organisation with a seat count, which may fit the addons.

### License

The Worker signs a license token with an Ed25519 key. The token lists the account's product keys and is valid for about 30 days. The hub verifies it with an embedded public key and refreshes it when online.

Sign-in is required, so the hub's first screen is the sign-in screen. Three cases follow from that.

- **First run.** The hub needs the network once, to sign in and fetch a token.
- **Offline.** The hub runs on its stored token until the token expires. Past that it asks the user to reconnect.
- **Refund or dispute.** The Worker stops issuing tokens. The hub stops when the stored token expires, so access can outlast a refund by up to 30 days.

The repository is public, so the check inside the hub is honor-level. It gates the released build. A person who builds from source can remove it. The addons run on the Worker, so their paywall is enforced.

## Remote features (sketch)

### Multi-machine environments

A host is a machine that runs the Rofoundry server. A client on another machine drives it. Follow t3code:

1. The host links to the account with the device flow and registers a public key.
2. The Worker allocates a tunnel hostname for the host.
3. A client asks the Worker for a one-time credential bound to the client's key, then connects to the host direct.

The Worker never holds a host session token. Most of the work is local. Today the server binds `127.0.0.1` and trusts one credential passed over IPC. Remote access needs sessions and scopes on the host first.

Studio runs only on a Windows or Mac host. A VPS host runs agents and the compiler.

### Remote schedules

A schedule lives on the host that runs it. The cloud lets the desktop manage a schedule on another host through the environment link. The Worker runs no agent and holds no model credential.

A webhook trigger needs a stable URL. The Worker forwards it to the host. t3code holds webhooks in a Durable Object per link while the host is offline.

### Organisations and shared asset banks

Better Auth's organization plugin provides organisations, roles, invitations and a member limit.

An asset bank is R2 objects plus D1 rows. The local asset library already records a digest per file, so sync is a push and pull by digest. The hub uploads straight to R2 with a signed URL. The Worker does not proxy the bytes. Each organisation has a storage quota.

R2 storage bills every month. An asset bank is an addon, not part of the lifetime price.

## Addon ideas

These are ideas, not designs. Each one attaches to a cloud `game`.

### Game wiki

A wiki matters through the life of a Roblox game. The hub can build one from the game's own data, so it stays accurate.

- **Build on the host.** An agent keeps an Astro project in the game repository. A generator script reads the game data, such as item tables, and writes the content. `astro build` runs on the host, so the build costs the cloud nothing.
- **Upload by digest.** The hub sends a manifest of paths and digests, then uploads only the files R2 does not have. A deployment is one manifest row. Publishing flips a pointer, and so does rollback.
- **Serve static files only.** A wildcard route maps `<slug>.<wiki-domain>` to the game's active manifest and reads from R2. No user code runs on the Worker.
- **Use a separate domain.** A wiki is HTML that the user wrote. On a subdomain of the account domain it could set cookies for the parent domain and phish under the Rofoundry name. Serve wikis from a domain used for nothing else.
- **Publish with the game.** Rebuild the wiki on **Promote to live**, behind the same human **Accept**.
- **Later.** Custom domains, and a wiki template in `packages/` with static search.

Public hosting needs reserved slugs, terms of use and a takedown path.

### Discord community bot

The user creates the server and invites the bot. The desktop scaffolds and manages the server.

- **One Discord application, owned by Rofoundry.** The desktop opens the install link. The redirect returns the guild id to the Worker with a signed state that names the account and the game.
- **A server plan in the game repository.** The plan declares channels, roles and permissions. An agent edits it, a human approves it, and the Worker applies the difference through the Discord REST API. Applying the same plan twice changes nothing.
- **Slash commands over the HTTP interactions endpoint.** That fits a Worker. Events such as a member joining need a gateway WebSocket that stays open. Leave them out at first.
- **Announcements.** Post release notes on **Promote to live** and link the wiki.
- **The bot token stays on the Worker.** It can act in every linked server. Every call checks that the account owns the link. Ask for the permissions the plan needs, never Administrator.

### Analytics

Custom analytics on the Rofoundry backend, close to real time, with a live dashboard in the desktop.

- **The game template ships the sender.** A server-side module batches events and posts them with `HttpService`. The ingest key is a Roblox secret. Client events go through the game server, so the key never reaches a player.
- **Typed events.** The hub owns the template, so the event schema can live with the game's types. An agent that adds a feature adds its events.
- **Ingest.** The Worker checks the key, then sends the batch to a Durable Object per game for live counters and to an append-only store for history.
- **Live dashboard.** The desktop holds a WebSocket to the game's Durable Object. The delay is the game's flush interval plus about a second.
- **Privacy.** Many players are children. Send no username, no chat and no free text. Use a per-game hashed player id. Check Roblox's terms for player data that leaves the platform.
- **Cost.** Every event costs money for as long as the game runs. Price by usage or by tier, with a hard cap per game and sampling above it.

## Pricing shape

The **Sold per** column is a suggestion. An addon that attaches to a `game` is sold per game. The others are sold per account or organisation.

| Product                    | Kind         | Sold per     | Why                                |
| -------------------------- | ------------ | ------------ | ---------------------------------- |
| Hub                        | One-time     | Account      | Runs on the buyer's machine        |
| Multi-machine environments | Undecided    | Account      | Costs one tunnel per host          |
| Asset bank                 | Subscription | Organisation | R2 storage                         |
| Wiki                       | Subscription | Game         | R2 storage and requests            |
| Discord bot                | Subscription | Game         | Worker requests                    |
| Analytics                  | Subscription | Game         | Cost grows with the game's players |

## Facts to check before building

These come from memory or from vendor documentation. None was run.

- The device flow from `apps/server`. The token works as a bearer in the Worker's own test.
- Workers KV cannot back Better Auth's secondary storage. Sessions and rate limits stay in D1 at first.
- Discord requires verification before a bot joins 100 servers.
- `HttpService` allows 500 requests per minute per game server.
- A first-level wildcard certificate covers `<slug>.<wiki-domain>`.

## Open decisions

These wait until the hub works end to end.

- Which addons are sold per account and which per game? [Pricing shape](#pricing-shape) holds a suggestion.
- Do the addons share one subscription with several items, or does each addon have its own?
- Which addon comes first? The wiki is the cheapest to run. Analytics is the most expensive.
- Which store keeps analytics history?
- How long is the license token valid? A shorter life closes the refund gap and shortens offline use.
