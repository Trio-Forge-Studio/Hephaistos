import type { ReleaseChannel } from "@rofoundry/contracts/release";

export function cloudDefine(value: string | undefined) {
  // GitHub Actions passes a variable that is not set as an empty string.
  if (!value) return { ROFOUNDRY_BUILD_CLOUD: "null" };
  const url = URL.parse(value);
  if (
    !url ||
    !/^https:\/\/[^/\\?#@\s]+\/?$|^http:\/\/127\.0\.0\.1:\d+\/?$/i.test(value) ||
    !url.hostname ||
    url.port === "0" ||
    /:\/?$/.test(value)
  ) {
    throw new Error(
      "Invalid ROFOUNDRY_CLOUD_URL. Expected an HTTPS origin or http://127.0.0.1:<port>.",
    );
  }
  return { ROFOUNDRY_BUILD_CLOUD: JSON.stringify(url.origin) };
}

declare const ROFOUNDRY_BUILD_CLOUD: string | null;
declare const ROFOUNDRY_BUILD_VERSION: string;
export const cloudOrigin =
  typeof ROFOUNDRY_BUILD_CLOUD === "undefined" ? null : ROFOUNDRY_BUILD_CLOUD;
export const appVersion =
  typeof ROFOUNDRY_BUILD_VERSION === "undefined" ? "0.0.0" : ROFOUNDRY_BUILD_VERSION;

export const ciVariables = ["CI", "GITHUB_ACTIONS", "GITLAB_CI", "JENKINS_URL"];
const yes = new Set(["true", "yes", "on", "1", "y"]);
const no = new Set(["false", "no", "off", "0", "n"]);

export function exportEnabled(
  origin: string | null,
  channel: ReleaseChannel,
  env: NodeJS.ProcessEnv,
  setting: boolean,
) {
  if (!origin || !setting || yes.has(env.DO_NOT_TRACK?.trim().toLowerCase() ?? "")) return false;
  const override = env.ROFOUNDRY_TELEMETRY_ENABLED?.trim().toLowerCase() ?? "";
  if (yes.has(override)) return true;
  if (no.has(override)) return false;
  const ci = ciVariables.some((key) => {
    const value = env[key]?.trim().toLowerCase();
    return value && value !== "false" && value !== "0";
  });
  return channel !== "dev" && !ci && !env.ROFOUNDRY_SMOKE_DIR && !env.ROFOUNDRY_HEADLESS;
}
