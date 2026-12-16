import { Schema } from "effect";

export const ReleaseChannel = Schema.Literals(["stable", "canary", "dev"]);
export type ReleaseChannel = typeof ReleaseChannel.Type;

export const releaseResourceAttributes = (channel: ReleaseChannel) => ({
  "rofoundry.release.channel": channel,
  "deployment.environment.name": channel === "dev" ? "development" : "production",
});

export const releaseDefine = (value: string | undefined) => {
  const channel = value ?? "dev";
  if (!Schema.is(ReleaseChannel)(channel)) {
    throw new Error(
      `Invalid ROFOUNDRY_RELEASE_CHANNEL ${JSON.stringify(channel)}. Expected stable, canary or dev.`,
    );
  }
  return { ROFOUNDRY_BUILD_CHANNEL: JSON.stringify(channel) };
};

declare const ROFOUNDRY_BUILD_CHANNEL: ReleaseChannel;
export const releaseChannel: ReleaseChannel =
  typeof ROFOUNDRY_BUILD_CHANNEL === "undefined" ? "dev" : ROFOUNDRY_BUILD_CHANNEL;
