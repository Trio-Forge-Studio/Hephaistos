import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectId } from "@rofoundry/contracts/ipc";
import * as Effect from "effect/Effect";
import { safeStorage } from "electron";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { makeConnection } from "./ElevenLabs.ts";
import { resolveKey, settings } from "./GenerationKeys.ts";

const execFile = vi.hoisted(() =>
  vi.fn<
    (
      exe: string,
      args: string[],
      options: { cwd: string; env: NodeJS.ProcessEnv; windowsHide: boolean; timeout: number },
      callback: (error: Error | null, stdout: string) => void,
    ) => { kill: () => void }
  >(),
);
vi.mock("node:child_process", () => ({ execFile }));
vi.mock("electron", () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    encryptStringAsync: vi.fn(async (value: string) => Buffer.from(value)),
    decryptStringAsync: async (bytes: Buffer) => ({ result: bytes.toString() }),
  },
}));

const secret = "sk_" + "a".repeat(32);
const project = ProjectId.make(randomUUID());
const start = (projectId: ProjectId | null) =>
  ({ action: "connect", id: randomUUID(), projectId }) as const;
function setup() {
  const home = mkdtempSync(join(tmpdir(), "elevenlabs-test-"));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  return {
    home,
    connection: makeConnection(home),
    read: (id: ProjectId) => Effect.runPromise(resolveKey(home, id, "elevenlabs")),
  };
}
function simulate(status: string, contents = "ELEVENLABS_API_KEY=" + secret + "\n") {
  execFile.mockImplementationOnce((_exe, _args, { cwd }, done) => {
    writeFileSync(join(cwd, ".env"), contents);
    queueMicrotask(() =>
      done(null, JSON.stringify({ details: { key_status: status }, say: "private output" })),
    );
    return { kill: vi.fn() };
  });
}
afterEach(() => {
  vi.unstubAllEnvs();
  for (const [, , options] of execFile.mock.calls) expect(existsSync(options.cwd)).toBe(false);
  execFile.mockReset();
});

// Both start the bundled @elevenlabs/cli-win32-x64, which exists only on Windows.
const windows = it.runIf(process.platform === "win32");

windows("imports a verified CLI key as default and keeps project overrides separate", async () => {
  const { connection, read } = setup();
  vi.stubEnv("ELEVENLABS_API_KEY", "shell-key");
  vi.stubEnv("OPENAI_API_KEY", "another-key");
  simulate("created");
  expect(await connection.handle(start(null))).toEqual({ ok: true });
  const [exe, args, options] = execFile.mock.calls[0]!;
  expect(exe).toMatch(/elevenlabs\.exe$/i);
  expect(args).toEqual(["onboard", "init", "--env-path", ".env", "--format", "json"]);
  expect(options.env.ELEVENLABS_API_KEY).toBeUndefined();
  expect(options.env.OPENAI_API_KEY).toBeUndefined();
  expect(options.windowsHide).toBe(true);
  expect(options.timeout).toBeGreaterThan(0);
  expect(await read(project)).toBe(secret);
  const override = "sk_" + "b".repeat(32);
  simulate("created", "ELEVENLABS_API_KEY=" + override + "\r\n");
  expect(await connection.handle(start(project))).toEqual({ ok: true });
  expect(await read(project)).toBe(override);
  expect(await read(ProjectId.make(randomUUID()))).toBe(secret);
});

it.each([
  "sign_in_failed",
  "not_permitted",
  "clipboard_invalid",
  "could_not_verify",
  "no_key",
  "created",
])("preserves the current key after %s with no usable handoff", async (status) => {
  const { connection, home, read } = setup();
  await Effect.runPromise(
    settings(home, { projectId: project, change: { provider: "elevenlabs", apiKey: "previous" } }),
  );
  simulate(status, status === "created" ? "ELEVENLABS_API_KEY=invalid\n" : undefined);
  const response = await connection.handle(start(project));
  expect(response.ok).toBe(false);
  expect(JSON.stringify(response)).not.toMatch(/private output|sk_|previous/);
  expect(await read(project)).toBe("previous");
});

windows(
  "rejects simultaneous connections and waits for CLI termination before cleaning up",
  async () => {
    const { connection, read } = setup();
    const started = Promise.withResolvers<void>();
    execFile.mockImplementationOnce((_exe, _args, { cwd }, done) => {
      started.resolve();
      return {
        kill() {
          writeFileSync(join(cwd, ".env"), "ELEVENLABS_API_KEY=" + secret);
          done(new Error("private diagnostic"), "");
        },
      };
    });
    const request = start(null);
    const first = connection.handle(request);
    await started.promise;
    expect((await connection.handle(start(project))).ok).toBe(false);
    await connection.handle({ action: "cancel", id: randomUUID() });
    expect(connection.busy()).toBe(true);
    await connection.handle({ action: "cancel", id: request.id });
    expect(await first).toEqual({ ok: false, message: "Connection cancelled." });
    expect(await read(project)).toBeNull();
    expect(connection.busy()).toBe(false);
  },
);

it("does not open a browser without encrypted storage and sanitizes CLI failures", async () => {
  const { connection } = setup();
  vi.spyOn(safeStorage, "isAsyncEncryptionAvailable").mockResolvedValueOnce(false);
  expect((await connection.handle(start(null))).ok).toBe(false);
  expect(execFile).not.toHaveBeenCalled();
  execFile.mockImplementationOnce((_exe, _args, _options, done) => {
    queueMicrotask(() => done(new Error(secret), secret));
    return { kill: vi.fn() };
  });
  const reply = await connection.handle(start(null));
  expect(reply.ok).toBe(false);
  expect(JSON.stringify(reply)).not.toContain(secret);
});
