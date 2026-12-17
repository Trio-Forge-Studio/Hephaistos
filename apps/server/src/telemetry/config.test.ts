import { expect, it } from "vitest";
import { cloudDefine, exportEnabled } from "./config.ts";

const cloud = "https://cloud.example";
it("stamps only cloud origins and explicit loopback test ports", () => {
  for (const unset of [undefined, ""]) {
    expect(cloudDefine(unset)).toEqual({ ROFOUNDRY_BUILD_CLOUD: "null" });
  }
  for (const origin of [cloud, "http://127.0.0.1:8123", cloud + ":9443"]) {
    expect(cloudDefine(origin + "/")).toEqual({ ROFOUNDRY_BUILD_CLOUD: JSON.stringify(origin) });
  }
  for (const invalid of [
    " ",
    "broken",
    "http://cloud.example",
    "http://localhost:9000",
    "http://127.0.0.1",
    "http://127.0.0.1:99999",
    "https://user@cloud.example",
    cloud + "/path",
    cloud + "/..",
    cloud + "?",
    cloud + "#",
  ]) {
    expect(() => cloudDefine(invalid)).toThrow(/ROFOUNDRY_CLOUD_URL/);
  }
});

const force = { ROFOUNDRY_TELEMETRY_ENABLED: "true" };
it.each([
  [cloud, "stable", {}, true, true],
  [cloud, "canary", { CI: "false", GITHUB_ACTIONS: "0" }, true, true],
  [cloud, "dev", {}, true, false],
  [cloud, "stable", { CI: "1" }, true, false],
  [cloud, "stable", { GITHUB_ACTIONS: "true" }, true, false],
  [cloud, "stable", { GITLAB_CI: "true" }, true, false],
  [cloud, "stable", { JENKINS_URL: "https://ci.example" }, true, false],
  [cloud, "stable", { ROFOUNDRY_SMOKE_DIR: "test" }, true, false],
  [cloud, "stable", { ROFOUNDRY_HEADLESS: "800x600" }, true, false],
  [cloud, "stable", { ROFOUNDRY_TELEMETRY_ENABLED: "false" }, true, false],
  [cloud, "stable", { ROFOUNDRY_TELEMETRY_ENABLED: "0" }, true, false],
  [
    cloud,
    "dev",
    { ...force, CI: "1", ROFOUNDRY_SMOKE_DIR: "test", ROFOUNDRY_HEADLESS: "800x600" },
    true,
    true,
  ],
  [cloud, "stable", { ...force, DO_NOT_TRACK: "1" }, true, false],
  [cloud, "stable", force, false, false],
  [null, "stable", force, true, false],
] as const)("gates %s %s %j setting=%s", (origin, channel, env, setting, expected) => {
  expect(exportEnabled(origin, channel, env, setting)).toBe(expected);
});
