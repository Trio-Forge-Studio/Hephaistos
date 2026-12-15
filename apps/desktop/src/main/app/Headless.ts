import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export class HeadlessError extends Schema.TaggedError<HeadlessError>()("HeadlessError", {
  reason: Schema.String,
}) {}

export type WindowSize = { readonly width: number; readonly height: number };

const MIN = 320;
const MAX = 7680;

/**
 * Reads `HEPHAISTOS_HEADLESS`, a `<width>x<height>` window size that `vp run headless` sets.
 * A packaged app ignores it, so headless rendering stays a development tool.
 */
export const windowSize = (value: Option.Option<string>, packaged: boolean) =>
  Effect.gen(function* () {
    if (packaged || Option.isNone(value)) return Option.none<WindowSize>();
    const match = /^(\d+)x(\d+)$/.exec(value.value);
    const width = Number(match?.[1]);
    const height = Number(match?.[2]);
    if (!match || [width, height].some((side) => side < MIN || side > MAX))
      return yield* new HeadlessError({
        reason: `HEPHAISTOS_HEADLESS must be <width>x<height> between ${MIN} and ${MAX}, got "${value.value}"`,
      });
    return Option.some<WindowSize>({ width, height });
  });
