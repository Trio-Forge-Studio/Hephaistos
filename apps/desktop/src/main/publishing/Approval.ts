import type { PublishInput, PublishResult } from "@hephaistos/contracts/ipc";
import * as Effect from "effect/Effect";
import type { MessageBoxOptions } from "electron";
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

export const publishApproved = Effect.fnUntraced(
  function* (
    dataDirectory: string,
    input: PublishInput,
    publish: (input: PublishInput) => Effect.Effect<PublishResult>,
    storageWarning: Effect.Effect<void>,
  ) {
    const project = { dataDirectory, projectId: input.projectId };
    const apiKey = input.apiKey || (yield* readKey(project));
    const result = yield* publish({ ...input, apiKey });
    if (result.ok && input.apiKey) {
      yield* writeKey({ ...project, apiKey }).pipe(Effect.catch(() => storageWarning));
    }
    return result;
  },
  Effect.catch((error) => Effect.succeed({ ok: false as const, message: error.message })),
);
