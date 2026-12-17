# Performance traces

Rofoundry uses traces to find slow operations and failures in the local server. Sharing is on by default for stable and canary builds configured with Rofoundry’s cloud service.

## Turn sharing off

Open **Settings > Privacy** and turn off **Share performance traces**. This stops export immediately and discards waiting spans. It cannot recall data already sent. The choice applies to every project in this desktop profile, including when you switch between Windows and WSL.

You can also set either environment variable before starting the desktop app.

- `DO_NOT_TRACK=1` disables sharing.
- `ROFOUNDRY_TELEMETRY_ENABLED=false` disables sharing.

Development builds, smoke tests, headless runs and CI runs skip export by default. Rofoundry checks `CI`, `GITHUB_ACTIONS`, `GITLAB_CI` and `JENKINS_URL`. Empty values, `false` and `0` do not indicate CI. For testing, `ROFOUNDRY_TELEMETRY_ENABLED=true` overrides those defaults. The switch and `DO_NOT_TRACK` still take priority. Builds made without `ROFOUNDRY_CLOUD_URL` never send traces. Release builds read it from the repository variable of that name.

## What leaves your device

Each completed operation produces a span. It contains the operation name (for example, `ProjectStore.list`), its kind, start time, duration and outcome (success, failure or interruption). Random trace, span and parent span IDs link related operations. Each batch also includes the app version, release channel, platform, runtime (`server`) and a random identifier that changes each time the local server starts.

Traces never include prompts, file contents, paths, keys, account details, thread IDs, error messages or logs. The desktop main process and renderer keep their diagnostics in memory. Turning sharing off leaves local diagnostics available until the app closes.

## Where traces go

The server posts batches to `/v1/telemetry` on Rofoundry’s Cloudflare Worker. The Worker validates them and forwards traces to Axiom. Like any network service, the Worker receives the connection’s IP address. The app does not include that address in the trace data. The Axiom token stays on the Worker.

The server sends every 10 seconds or when 256 spans are waiting. It keeps up to 2,048 waiting spans in memory, dropping the oldest first. Failed requests and requests that take longer than 10 seconds are discarded without retries. At shutdown the server allows one second for a final send.
