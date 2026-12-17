import { expect, test } from "vitest";
import { canaryDue, latestTags, nextCanary, parseVersion, promote } from "./release.ts";

const now = new Date("2026-12-16T18:00:00Z");
const tags = latestTags([
  "v0.10.0",
  "v0.9.9",
  "v0.11.0-canary.20261216.10",
  "v0.11.0-canary.20261216.9",
  "v0.11.0-canary.20261215.99",
  "v0.9.0-canary.20261216.120",
  "v1.0.0-beta.1",
  "unrelated",
]);

test("installer accepts stable versions and dated canaries only", () => {
  expect(parseVersion("0.4.0")?.base).toBe("0.4.0");
  expect(parseVersion("1.2.3-canary.20240229.1")?.base).toBe("1.2.3");
  for (const invalid of [
    "v1.2.3",
    "1.02.3",
    "1.2",
    "1.2.3+build",
    "1.2.3-beta.1",
    "1.2.3-canary.20260229.1",
    "1.2.3-canary.2026121.1",
    "1.2.3-canary.20261216.01",
    "1.2.3-canary.20261216.1+build",
  ])
    expect(parseVersion(invalid)).toBeUndefined();
});

test("canaries advance in semver order across numeric components, UTC days and base versions", () => {
  expect(nextCanary("0.11.0", latestTags([]), now)).toBe("0.11.0-canary.20261216.1");
  expect(tags.canary?.version).toBe("0.11.0-canary.20261216.10");
  expect(nextCanary("0.11.0", tags, now)).toBe("0.11.0-canary.20261216.11");
  expect(nextCanary("0.11.0", tags, new Date("2026-12-16T20:00:00-04:00"))).toBe(
    "0.11.0-canary.20261217.1",
  );
  expect(nextCanary("0.12.0", tags, now)).toBe("0.12.0-canary.20261216.1");
  expect(() => nextCanary("0.11.0", tags, new Date("2026-12-15"))).toThrow(/higher/);
  expect(() => nextCanary("0.10.1", tags, now)).toThrow(/higher/);
});

test("even manual canaries require a version bump above the highest stable tag", () => {
  for (const version of ["0.9.9", "0.10.0"]) {
    expect(() => nextCanary(version, tags, now)).toThrow(/Bump.*0\.10\.0/);
  }
});

test("scheduled canaries require new commits and six hours since publication", () => {
  const scheduled = {
    manual: false,
    paused: false,
    bumped: true,
    changed: true,
    publishedAt: new Date("2026-12-16T12:00:00Z"),
    now,
  };
  expect(canaryDue(scheduled)).toBe(true);
  expect(canaryDue({ ...scheduled, publishedAt: undefined })).toBe(true);
  expect(canaryDue({ ...scheduled, changed: false })).toBe(false);
  expect(canaryDue({ ...scheduled, paused: true })).toBe(false);
  expect(canaryDue({ ...scheduled, bumped: false })).toBe(false);
  expect(canaryDue({ ...scheduled, publishedAt: new Date("2026-12-16T12:00:01Z") })).toBe(false);
  expect(
    canaryDue({ ...scheduled, manual: true, paused: true, changed: false, publishedAt: now }),
  ).toBe(true);
});

test("stable only promotes the highest canary, even if an older release remains public", () => {
  expect(promote(tags, true)).toBe("0.11.0");
  expect(() => promote(tags, false)).toThrow(/public prerelease/);
  expect(() => promote(latestTags([]), false)).toThrow(/Publish a canary/);
  expect(() => promote(latestTags(["v0.11.0", "v0.11.0-canary.20261216.1"]), true)).toThrow(
    /already stable/,
  );
});
