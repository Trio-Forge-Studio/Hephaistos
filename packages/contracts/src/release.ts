import { Schema } from "effect";

export const ReleaseChannel = Schema.Literals(["stable", "canary", "dev"]);
export type ReleaseChannel = typeof ReleaseChannel.Type;

// Installers, update feeds and runtime archives, served from a public R2 bucket in the
// production Cloudflare account. Installed builds keep this address until they update.
export const downloadsHost = "download.rofoundry.com";
export const downloadsUrl = `https://${downloadsHost}`;
export const downloadsBucket = (stage: string) => `rofoundry-downloads-${stage}`;
export const updateFeedUrl = `${downloadsUrl}/win`;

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
