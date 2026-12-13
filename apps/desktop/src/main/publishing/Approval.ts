import type { AssetUploadInput, PublishInput } from "@hephaistos/contracts/ipc";
import * as Effect from "effect/Effect";
import { app, type Event, type MessageBoxOptions } from "electron";
import { readKey, writeKey } from "./Keys.ts";

export function confirmation(input: PublishInput): MessageBoxOptions {
  const live = input.target === "live";
  return {
    type: "warning",
    buttons: ["Cancel", "Accept"],
    defaultId: 0,
    cancelId: 0,
    title: live ? "Live publication" : "Staging publication",
    message: live
      ? "Publish the staged build to your live place?"
      : "Publish this commit to your staging place?",
    detail: [
      "Universe " + input.universeId,
      "Place " + input.placeId,
      "Commit " + input.commit,
      live
        ? "Accept uploads the staged build immediately. Players can receive this version."
        : "Check that this is a staging place. Accept uploads this version immediately.",
    ].join("\n"),
  };
}

const label = (value: string) =>
  JSON.stringify(value).replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (character) => "\\u{" + character.codePointAt(0)!.toString(16) + "}",
  );

export function assetConfirmation(input: AssetUploadInput): MessageBoxOptions {
  return {
    type: "warning",
    buttons: ["Cancel", "Accept"],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    title: "Roblox asset upload",
    message: "Upload this asset version to Roblox?",
    detail: [
      "Project ID: " + label(input.projectId),
      "Asset: " + label(input.name),
      "Asset ID: " + input.assetId,
      "Kind: " + label(input.kind),
      "Version: " + input.version,
      "SHA-256: " + input.sha256,
      "Roblox creator: " + input.creatorType + " " + input.creatorId,
      "",
      "Accept uploads this asset immediately.",
    ].join("\n"),
  };
}

export const confirmUpload = Effect.fnUntraced(function* <Result>(
  owner: {
    on(event: "close", listener: (event: Event) => void): unknown;
    off(event: "close", listener: (event: Event) => void): unknown;
  },
  choose: () => Promise<{ response: number }>,
  cancelled: string,
  upload: Effect.Effect<Result>,
) {
  const choice = yield* Effect.promise(choose);
  if (choice.response !== 1) return { ok: false as const, message: cancelled };
  const waitForUpload = (event: Event) => event.preventDefault();
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      owner.on("close", waitForUpload);
      app.on("before-quit", waitForUpload);
    }),
    () =>
      Effect.sync(() => {
        owner.off("close", waitForUpload);
        app.off("before-quit", waitForUpload);
      }),
  );
  return yield* upload;
}, Effect.scoped);

export const uploadWithProjectKey = Effect.fnUntraced(
  function* <Input extends { projectId: string; apiKey: string }, Result extends { ok: boolean }>(
    dataDirectory: string,
    input: Input,
    upload: (input: Input) => Effect.Effect<Result>,
    storageWarning: Effect.Effect<void>,
  ) {
    const project = { dataDirectory, projectId: input.projectId };
    const apiKey = input.apiKey || (yield* readKey(project));
    const result = yield* upload({ ...input, apiKey });
    if (result.ok && input.apiKey) {
      yield* writeKey({ ...project, apiKey }).pipe(Effect.catch(() => storageWarning));
    }
    return result;
  },
  Effect.catch((error) => Effect.succeed({ ok: false as const, message: error.message })),
);
