import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import { expect, it } from "vitest";
import { windowSize } from "./Headless.ts";

const read = (value: string | undefined, packaged = false) =>
  Effect.runSyncExit(windowSize(Option.fromNullishOr(value), packaged));

it("reads a window size only in an unpackaged app", () => {
  expect(read("760x520")).toEqual(Exit.succeed(Option.some({ width: 760, height: 520 })));
  expect(read(undefined)).toEqual(Exit.succeed(Option.none()));
  expect(read("760x520", true)).toEqual(Exit.succeed(Option.none()));
});

it("rejects a malformed or out of range size", () => {
  for (const value of ["1", "760 x 520", "100x520", "760x9000", "760x520x2"])
    expect(Exit.isFailure(read(value))).toBe(true);
});
