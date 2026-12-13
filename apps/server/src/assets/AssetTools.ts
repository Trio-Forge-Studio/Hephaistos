import {
  AssetId,
  AssetKind,
  AssetPrompt,
  AssetRevision,
  ThreadId,
  TextModel,
  type Asset,
  type ThreadError,
} from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Tool } from "../mcp/Gateway.ts";
import { problem } from "../threads/Conversation.ts";
import type { make } from "./Library.ts";

const isThreadId = Schema.is(ThreadId);

function metadata(asset: Asset, revision: AssetRevision) {
  return {
    assetId: asset.id,
    name: revision.name,
    kind: asset.kind,
    favorite: asset.favorite,
    version: revision.version,
    status: revision.status,
    mime: revision.mime,
    bytes: revision.bytes,
    sha256: revision.sha256,
    createdAt: revision.createdAt,
    ...(revision.robloxId === undefined ? {} : { robloxId: revision.robloxId }),
    provenance: {
      generator: revision.generator,
      model: revision.model,
      prompt: revision.prompt,
      seed: revision.seed,
      ...(revision.threadId === undefined ? {} : { threadId: revision.threadId }),
      ...(revision.reference === undefined ? {} : { reference: revision.reference }),
    },
  };
}

export function assetTools(library: ReturnType<typeof make>): Tool[] {
  const tool = <S extends Tool["parameters"]>(
    name: string,
    description: string,
    parameters: S,
    run: (
      store: ReturnType<typeof library.forProject>,
      input: Schema.Struct<S>["Type"],
      threadId: ThreadId,
    ) => Effect.Effect<Schema.JsonObject, ThreadError>,
  ): Tool => ({
    name,
    description,
    parameters,
    run: ({ projectId, threadId }, args) =>
      Effect.gen(function* () {
        if (!projectId || !isThreadId(threadId)) return yield* problem("Missing project thread.");
        const input = yield* Schema.decodeUnknownEffect(Schema.Struct(parameters))(args);
        return { structuredContent: yield* run(library.forProject(projectId), input, threadId) };
      }).pipe(
        Effect.catchTag("ThreadError", (error) =>
          Effect.succeed({ isError: true, structuredContent: { message: error.reason } }),
        ),
      ),
  });

  return [
    tool(
      "asset_list",
      "List revision metadata and Roblox IDs in this project's asset library. Filter by asset ID, kind, status, or text in the name and prompt. Return up to 20 results by default, with a maximum of 50. Use nextOffset to continue.",
      {
        assetId: Schema.optionalKey(AssetId),
        kind: Schema.optionalKey(AssetKind),
        status: Schema.optionalKey(AssetRevision.fields.status),
        query: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
        limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
        offset: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
      },
      (store, { assetId, kind, status, query = "", limit = 20, offset = 0 }) =>
        Effect.map(store.list, (assets) => {
          const search = query.trim().toLowerCase();
          const revisions = assets.flatMap((asset) => {
            if ((assetId && asset.id !== assetId) || (kind && asset.kind !== kind)) return [];
            const nameMatches = asset.name.toLowerCase().includes(search);
            return asset.revisions
              .filter(
                (revision) =>
                  (!status || revision.status === status) &&
                  (nameMatches ||
                    revision.name.toLowerCase().includes(search) ||
                    revision.prompt.toLowerCase().includes(search)),
              )
              .map((revision) => ({ asset, revision }));
          });
          return {
            revisions: revisions
              .slice(offset, offset + limit)
              .map(({ asset, revision }) => metadata(asset, revision)),
            nextOffset: revisions.length > offset + limit ? offset + limit : null,
          };
        }),
    ),
    tool(
      "asset_generate",
      "Stage one asset for review. Only kind=model accepts model {provider, model, effort?} to write a Blender script. Omit it for the default 3D model or offline Blender presets if unset. An unavailable choice returns available provider/model IDs. Images use local presets. Sound and music require a saved ElevenLabs key.",
      { kind: AssetKind, prompt: AssetPrompt, model: Schema.optionalKey(TextModel) },
      (store, { kind, prompt, model }, threadId) =>
        Effect.gen(function* () {
          if (model && kind !== "model") return yield* problem("Only 3D assets accept a model.");
          const [sample] = yield* store.generate(
            kind === "model" && (model || library.scriptModel)
              ? { kind, prompt, count: 1, generator: "agent", ...(model && { model }) }
              : {
                  kind,
                  prompt,
                  count: 1,
                  generator:
                    kind === "model"
                      ? "blender"
                      : kind === "sound" || kind === "music"
                        ? "elevenlabs"
                        : "local",
                },
            threadId,
          );
          if (!sample) return yield* problem("No asset was generated.");
          const [asset] = yield* store.save([{ sampleId: sample.id, name: sample.name }]);
          if (!asset) return yield* problem("The generated asset could not be saved for review.");
          return { asset: metadata(asset, asset.revisions[0]) };
        }),
    ),
  ];
}
