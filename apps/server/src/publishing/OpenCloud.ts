import { setTimeout as delay } from "node:timers/promises";
import type { PublishTarget } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class PublishError extends Schema.TaggedError<PublishError>()("PublishError", {
  message: Schema.String,
  uncertain: Schema.Boolean,
}) {}

const origin = "https://apis.roblox.com";
const location = Schema.is(Schema.Struct({ universeId: Schema.Int }));
const operation = Schema.is(
  Schema.Struct({
    path: Schema.String.check(Schema.isPattern(/^operations\/[A-Za-z0-9_-]+$/)),
  }),
);
const progress = Schema.is(
  Schema.Struct({
    done: Schema.optionalKey(Schema.Boolean),
    error: Schema.optionalKey(Schema.Struct({ code: Schema.Int })),
    response: Schema.optionalKey(
      Schema.Struct({
        path: Schema.String,
        revisionId: Schema.String.check(Schema.isPattern(/^[1-9]\d*$/)),
        isPublished: Schema.Boolean,
      }),
    ),
  }),
);

interface Destination {
  readonly target: PublishTarget;
  readonly universeId: string;
  readonly placeId: string;
  readonly apiKey: string;
}

export const upload = (
  { target, universeId, placeId, apiKey }: Destination,
  bytes: Buffer<ArrayBuffer>,
) =>
  Effect.tryPromise({
    try: async (interrupt) => {
      const signal = AbortSignal.any([interrupt, AbortSignal.timeout(120_000)]);
      const options = { signal, redirect: "error" as const };
      const rejected = (message: string) => new PublishError({ message, uncertain: false });
      const invalid = rejected(
        `Could not verify the ${target} place and universe. Check both IDs.`,
      );
      const check = await fetch(`${origin}/universes/v1/places/${placeId}/universe`, options).catch(
        () => {
          throw invalid;
        },
      );
      if (!check.ok) throw invalid;
      const place: unknown = await check.json().catch(() => null);
      if (
        !location(place) ||
        !Number.isSafeInteger(place.universeId) ||
        String(place.universeId) !== universeId
      )
        throw invalid;

      const body = new FormData();
      body.set("request", `{"assetId":${placeId},"assetType":"Place","published":true}`);
      body.set("fileContent", new Blob([bytes], { type: "application/octet-stream" }), "game.rbxl");
      const headers = { "x-api-key": apiKey };
      const response = await fetch(`${origin}/assets/v1/assets/${placeId}`, {
        ...options,
        method: "PATCH",
        headers,
        body,
      });
      if (response.status >= 400 && response.status < 500 && response.status !== 408)
        throw rejected(`The ${target} upload returned HTTP ${response.status}.`);
      if (!response.ok) throw new Error();
      const job: unknown = await response.json();
      if (!operation(job)) throw new Error();

      const confirm = async (): Promise<number> => {
        const poll = await fetch(`${origin}/assets/v1/${job.path}`, { ...options, headers });
        if (!poll.ok) throw new Error();
        const state: unknown = await poll.json();
        if (!operation(state) || state.path !== job.path || !progress(state)) throw new Error();
        if (state.done) {
          if (state.error)
            throw rejected(`Roblox rejected the ${target} upload (code ${state.error.code}).`);
          const result = state.response;
          if (
            !result?.isPublished ||
            result.path !== `assets/${placeId}` ||
            !Number.isSafeInteger(Number(result.revisionId))
          )
            throw new Error();
          return Number(result.revisionId);
        }
        await delay(1000, undefined, { signal });
        return confirm();
      };
      return confirm();
    },
    catch: (cause) =>
      cause instanceof PublishError
        ? cause
        : new PublishError({
            message: `Could not confirm publication. Check ${target} version history before retrying.`,
            uncertain: true,
          }),
  });
