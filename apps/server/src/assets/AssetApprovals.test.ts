import { randomUUID } from "node:crypto";
import process from "node:process";
import { ThreadError } from "@hephaistos/contracts";
import { ProjectId, type AssetUploadInput } from "@hephaistos/contracts/ipc";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vitest";
import { listenAssetUploads } from "./AssetApprovals.ts";

vi.mock("node:process", async () => ({
  default: Object.assign(new (await import("node:events")).EventEmitter(), {
    connected: true,
    send: vi.fn(),
  }),
}));

it("routes validated private asset commands and removes its listener on scope exit", async () => {
  const input: AssetUploadInput = {
    projectId: ProjectId.make(randomUUID()),
    assetId: randomUUID(),
    version: 1,
    sha256: "a".repeat(64),
    name: "Gate",
    kind: "model",
    creatorType: "user",
    creatorId: "123",
    apiKey: "fixture-key",
  };
  const command = { type: "upload-asset", input, nonce: randomUUID() };
  const withoutKey = { ...command, nonce: randomUUID(), input: { ...input, apiKey: "" } };
  const rejected = {
    ...command,
    nonce: randomUUID(),
    input: { ...input, version: 2 },
  };
  const upload = vi.fn((request: AssetUploadInput) =>
    request.version === 1
      ? Effect.succeed("789")
      : Effect.fail(new ThreadError({ reason: "Rejected " + request.apiKey })),
  );
  using send = vi.spyOn(process, "send");
  const baseline = process.listenerCount("message");
  await Effect.runPromise(
    Effect.gen(function* () {
      const done = yield* Deferred.make<void>();
      const replies: unknown[] = [];
      send.mockImplementation((message) => {
        replies.push(message);
        if (replies.length === 3) Deferred.doneUnsafe(done, Effect.void);
        return true;
      });
      yield* listenAssetUploads(upload);
      process.emit("message", { ...command, type: "publish" }, undefined);
      process.emit("message", { ...command, nonce: "invalid" }, undefined);
      process.emit("message", { ...command, input: { ...input, sha256: "invalid" } }, undefined);
      process.emit("message", { ...command, input: { ...input, extra: true } }, undefined);
      process.emit("message", withoutKey, undefined);
      process.emit("message", rejected, undefined);
      yield* Deferred.await(done);
      expect(upload.mock.calls).toEqual([[input], [rejected.input]]);
      expect(replies).toEqual([
        {
          type: "asset-upload-result",
          nonce: command.nonce,
          result: { ok: true, robloxId: "789" },
        },
        {
          type: "asset-upload-result",
          nonce: withoutKey.nonce,
          result: { ok: false, message: "Enter an Open Cloud key before uploading the asset." },
        },
        {
          type: "asset-upload-result",
          nonce: rejected.nonce,
          result: { ok: false, message: "Rejected [redacted]" },
        },
      ]);
    }).pipe(Effect.scoped),
  );
  expect(process.listenerCount("message")).toBe(baseline);
});
