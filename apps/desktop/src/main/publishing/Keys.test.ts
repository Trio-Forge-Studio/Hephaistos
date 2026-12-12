import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectId, type PublishInput, ThreadId } from "@hephaistos/contracts/ipc";
import { safeStorage } from "electron";
import * as Effect from "effect/Effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { KeyError, readKey, writeKey } from "./Keys.ts";
import { confirmation, publishApproved } from "./Approval.ts";

vi.mock("electron", () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    encryptStringAsync: vi.fn(async (value: string) =>
      Buffer.from(Buffer.from(value).toString("base64")),
    ),
    decryptStringAsync: vi.fn(async (bytes: Buffer) => ({
      result: Buffer.from(bytes.toString(), "base64").toString(),
    })),
  },
}));

function fixture() {
  const dataDirectory = mkdtempSync(join(tmpdir(), "keys-"));
  onTestFinished(() => rmSync(dataDirectory, { recursive: true, force: true }));
  return { dataDirectory, projectId: "../project", apiKey: "synthetic-test-value" };
}

it("stores only the encrypted value and binds it to its project", async () => {
  const input = fixture();
  const directory = join(input.dataDirectory, "publishing");
  await Effect.runPromise(writeKey(input));
  const [name] = readdirSync(directory);
  const bytes = readFileSync(join(directory, name!));
  expect(bytes.includes(input.apiKey)).toBe(false);
  expect(await Effect.runPromise(readKey(input))).toBe(input.apiKey);
  await Effect.runPromise(writeKey({ ...input, apiKey: "replacement" }));
  expect(await Effect.runPromise(readKey(input))).toBe("replacement");
  const other = { ...input, projectId: "another" };
  await Effect.runPromise(writeKey(other));
  const second = readdirSync(directory).find((file) => file !== name);
  writeFileSync(join(directory, second!), bytes);
  expect(await Effect.runPromise(Effect.flip(readKey(other)))).toBeInstanceOf(KeyError);
});

it("fails closed without encryption and hides native errors", async () => {
  const input = fixture();
  vi.spyOn(safeStorage, "isAsyncEncryptionAvailable").mockResolvedValueOnce(false);
  expect(await Effect.runPromise(Effect.flip(writeKey(input)))).toBeInstanceOf(KeyError);
  vi.spyOn(safeStorage, "encryptStringAsync").mockRejectedValueOnce(new Error(input.apiKey));
  const error = await Effect.runPromise(Effect.flip(writeKey(input)));
  expect(JSON.stringify(error)).not.toContain(input.apiKey);
  expect(readdirSync(input.dataDirectory)).toEqual([]);
});

it("confirms each destination separately and rotates one shared key only after success", async () => {
  const { dataDirectory, projectId, apiKey } = fixture();
  const staging: PublishInput = {
    projectId: ProjectId.make(projectId),
    threadId: ThreadId.make(randomUUID()),
    requestId: randomUUID(),
    target: "staging",
    universeId: "123",
    placeId: "456",
    commit: "a".repeat(40),
    apiKey,
  };
  const live: PublishInput = {
    ...staging,
    target: "live",
    placeId: "789",
    requestId: randomUUID(),
    apiKey: "",
  };
  for (const input of [staging, live]) {
    const prompt = confirmation(input);
    expect(prompt.message).toContain(input.target + " place");
    expect(prompt.detail).toContain(input.universeId);
    expect(prompt.detail).toContain(input.placeId);
    expect(prompt.detail).toContain(input.commit);
    expect(JSON.stringify(prompt)).not.toContain(apiKey);
    expect(prompt.buttons).toEqual(["Cancel", "Accept"]);
    expect(prompt.defaultId).toBe(0);
    expect(prompt.cancelId).toBe(0);
  }
  const upload = vi.fn((input: PublishInput) =>
    Effect.succeed(
      input.apiKey === "rejected"
        ? { ok: false as const, message: "Invalid key" }
        : { ok: true as const, version: 7 },
    ),
  );
  const warn = vi.fn();
  const accept = (input: PublishInput) =>
    Effect.runPromise(publishApproved(dataDirectory, input, upload, Effect.sync(warn)));
  expect((await accept({ ...staging, apiKey: "" })).ok).toBe(false);
  expect(upload).not.toHaveBeenCalled();
  expect((await accept(staging)).ok).toBe(true);
  expect((await accept({ ...live, apiKey: "rejected" })).ok).toBe(false);
  expect((await accept(live)).ok).toBe(true);
  expect(upload).toHaveBeenLastCalledWith({ ...live, apiKey });
  expect((await accept({ ...live, apiKey: "rotated" })).ok).toBe(true);
  expect((await accept({ ...staging, apiKey: "" })).ok).toBe(true);
  expect(upload).toHaveBeenLastCalledWith({ ...staging, apiKey: "rotated" });
  expect(readdirSync(join(dataDirectory, "publishing"))).toHaveLength(1);
  expect(warn).not.toHaveBeenCalled();
  vi.spyOn(safeStorage, "encryptStringAsync").mockRejectedValueOnce(new Error("locked"));
  expect((await accept(staging)).ok).toBe(true);
  expect(warn).toHaveBeenCalledOnce();
  expect(await Effect.runPromise(readKey({ dataDirectory, projectId }))).toBe("rotated");
});
