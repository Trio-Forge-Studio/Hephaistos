import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConnectionResult, ElevenLabsConnection, ProjectId } from "@hephaistos/contracts/ipc";
import { safeStorage } from "electron";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { settings } from "./GenerationKeys.ts";

const failed = (message: string) => ({ ok: false, message }) as const;
const unavailable = "ElevenLabs could not connect. Try again or enter an API key manually.";
const cancelled = "Connection cancelled.";
const storage = "Could not save an encrypted key on this device. Check secure storage.";
const result = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      details: Schema.Struct({ key_status: Schema.String }),
    }),
  ),
);

function onboard(cwd: string, signal: AbortSignal) {
  const local = createRequire(typeof __filename === "string" ? __filename : import.meta.url);
  const executable = local.resolve("@elevenlabs/cli-win32-x64");
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) =>
      /^(?:APPDATA|LOCALAPPDATA|USERPROFILE|HOME|PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMDATA|LANG)$/i.test(
        name,
      ),
    ),
  );
  return new Promise<string>((resolve) => {
    if (signal.aborted) return resolve("");
    const child = execFile(
      executable,
      ["onboard", "init", "--env-path", ".env", "--format", "json"],
      { cwd, env, windowsHide: true, timeout: 330_000, maxBuffer: 256 * 1024, encoding: "utf8" },
      (error, stdout) => {
        signal.removeEventListener("abort", stop);
        resolve(error ? "" : stdout);
      },
    );
    const stop = () => child.kill();
    signal.addEventListener("abort", stop, { once: true });
    child.stdin?.end();
  });
}

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: () => unavailable });
const receive = Effect.fnUntraced(function* (cwd: string, signal: AbortSignal) {
  const output = yield* attempt(() => onboard(cwd, signal));
  if (signal.aborted) return yield* Effect.fail(cancelled);
  const reply = result(output);
  if (Option.isNone(reply)) return yield* Effect.fail(unavailable);
  const status = reply.value.details.key_status;
  if (status === "not_permitted")
    return yield* Effect.fail(
      "This workspace does not allow you to create API keys. Ask an admin for a key and enter it manually.",
    );
  if (status !== "created") return yield* Effect.fail(unavailable);
  const contents = yield* attempt(() => readFile(join(cwd, ".env"), "utf8"));
  const apiKey = /^ELEVENLABS_API_KEY=(sk_[a-z0-9_]{20,4093})\r?\n?$/u.exec(contents)?.[1];
  if (!apiKey) return yield* Effect.fail(unavailable);
  return apiKey;
});

const connect = Effect.fnUntraced(
  function* (home: string, projectId: ProjectId | null, signal: AbortSignal) {
    if (!(yield* attempt(() => safeStorage.isAsyncEncryptionAvailable()))) return failed(storage);
    const key = yield* Effect.acquireUseRelease(
      attempt(() => mkdtemp(join(tmpdir(), "hephaistos-elevenlabs-"))),
      (cwd) => receive(cwd, signal),
      (cwd) =>
        attempt(() => rm(cwd, { recursive: true, force: true, maxRetries: 3 })).pipe(Effect.orDie),
    );
    if (signal.aborted) return failed(cancelled);
    const saved = yield* settings(home, {
      projectId,
      change: { provider: "elevenlabs", apiKey: key },
    });
    return saved.ok ? ({ ok: true } as const) : failed(storage);
  },
  Effect.catch((message) => Effect.succeed(failed(message))),
  Effect.catchDefect(() =>
    Effect.succeed(
      failed("Could not finish ElevenLabs setup. Check the temporary folder for an unsaved key."),
    ),
  ),
);

export function makeConnection(home: string) {
  let pending:
    | { id: string; controller: AbortController; done: Promise<ConnectionResult> }
    | undefined;
  function cancel() {
    pending?.controller.abort();
    return pending?.done ?? Promise.resolve(failed(cancelled));
  }
  function handle(request: ElevenLabsConnection): Promise<ConnectionResult> {
    if (request.action === "cancel")
      return pending?.id === request.id ? cancel() : Promise.resolve(failed(cancelled));
    if (pending) return Promise.resolve(failed("An ElevenLabs sign-in is already in progress."));
    const controller = new AbortController();
    const done = Effect.runPromise(connect(home, request.projectId, controller.signal)).finally(
      () => {
        pending = undefined;
      },
    );
    pending = { id: request.id, controller, done };
    return done;
  }
  return { handle, cancel, busy: () => !!pending };
}
