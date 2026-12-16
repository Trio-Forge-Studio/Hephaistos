import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { canaryDue, latestTags, needsBump, nextCanary, promote } from "./release.ts";

function git(...args: string[]) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

async function publication(tag: string) {
  const response = await fetch(
    `${process.env.GITHUB_API_URL}/repos/${process.env.GITHUB_REPOSITORY}/releases/tags/${tag}`,
    { headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } },
  );
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`Could not read release ${tag} (HTTP ${response.status}).`);
  const release = await response.json();
  if (release.draft || !release.prerelease || !release.published_at) return undefined;
  return new Date(release.published_at);
}

function preserveMigrations(previous: string, commit: string) {
  git("merge-base", "--is-ancestor", previous, commit);
  git(
    "diff",
    "--exit-code",
    "--no-renames",
    "--diff-filter=a",
    previous,
    commit,
    "--",
    "apps/server/drizzle/*/migration.sql",
  );
}

async function prepare() {
  const { CHANNEL, GITHUB_OUTPUT, GITHUB_ENV } = process.env;
  if (!GITHUB_OUTPUT || !GITHUB_ENV || (CHANNEL !== "canary" && CHANNEL !== "stable")) {
    throw new Error("Run this script from the Windows release workflow.");
  }

  const tags = latestTags(git("tag", "--list", "v*").split(/\r?\n/));
  const main = git("rev-parse", "HEAD");
  const tag = tags.canary && `v${tags.canary.version}`;
  const previous = tag && git("rev-parse", `refs/tags/${tag}^{commit}`);
  const manual = process.env.GITHUB_EVENT_NAME === "workflow_dispatch";
  const publishedAt = tag && (CHANNEL === "stable" || !manual) ? await publication(tag) : undefined;
  const now = new Date();
  const path = "apps/desktop/package.json";
  let version: string;
  if (CHANNEL === "stable") {
    version = promote(tags, publishedAt !== undefined);
    if (!previous) throw new Error("Missing canary commit.");
    git("merge-base", "--is-ancestor", previous, main);
    git("checkout", "--detach", previous);
    if (JSON.parse(readFileSync(path, "utf8")).version !== version) {
      throw new Error(`Expected ${version} at ${tag}.`);
    }
  } else {
    const desktop = JSON.parse(readFileSync(path, "utf8"));
    if (
      !canaryDue({
        manual,
        paused: process.env.PAUSE_CANARY?.toLowerCase() === "true",
        bumped: !needsBump(desktop.version, tags),
        changed: previous !== main,
        publishedAt,
        now,
      })
    ) {
      console.log(
        "Skipping scheduled canary (paused, version not bumped, no new commits or less than six hours since publication).",
      );
      return;
    }
    if (tag && !manual && !publishedAt)
      throw new Error(`No public prerelease for ${tag}. Dispatch a replacement canary manually.`);
    if (previous) preserveMigrations(previous, main);
    version = nextCanary(desktop.version, tags, now);
    writeFileSync(path, JSON.stringify({ ...desktop, version }, null, 2) + "\n");
  }
  const commit = git("rev-parse", "HEAD");
  if (tags.stable) preserveMigrations(`refs/tags/v${tags.stable.version}`, commit);
  console.log(`Building v${version} from ${commit}.`);
  appendFileSync(GITHUB_OUTPUT, `version=${version}\ncommit=${commit}\n`);
  appendFileSync(GITHUB_ENV, `SETUP=out/windows/Rofoundry-Setup-${version}-x64.exe\n`);
}

await prepare();
