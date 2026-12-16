import { releaseDefine, releaseResourceAttributes } from "@rofoundry/contracts/release";
import { expect, it } from "vitest";

it.each([
  ["dev", "development"],
  ["canary", "production"],
  ["stable", "production"],
] as const)("maps %s to %s", (channel, environment) => {
  expect(releaseResourceAttributes(channel)).toEqual({
    "rofoundry.release.channel": channel,
    "deployment.environment.name": environment,
  });
});

it("defaults only an unset release channel to dev", () => {
  expect(releaseDefine(undefined)).toEqual(releaseDefine("dev"));
  for (const value of ["", "nope"]) {
    expect(() => releaseDefine(value)).toThrow(/ROFOUNDRY_RELEASE_CHANNEL/);
  }
});
