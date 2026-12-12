import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeStorage } from "electron";
import * as Effect from "effect/Effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { KeyError, readKey, writeKey } from "./Keys.ts";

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
