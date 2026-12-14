import { appendFileSync } from "node:fs";

import { Schema } from "effect";
type Status = (typeof Statuses.Type)[number];

type Run = { url: string; sha: string; event: string; attempt: number };

export function classify(run: Run, sha: string, statuses: readonly Status[]) {
  const latest = statuses.find(({ state }) => state !== "inactive");
  if (
    latest?.state === "in_progress" &&
    sha === run.sha &&
    (latest.log_url === run.url || latest.log_url?.startsWith(run.url + "/"))
  ) {
    return "current";
  }
  switch (latest?.state) {
    case "success":
      return "success";
    case "waiting":
    case "pending":
    case "queued":
    case "in_progress":
      return "unfinished";
    default:
      return "failed";
  }
}

type Attempt = { result: ReturnType<typeof classify>; comparison: string };

export function decide(run: Run, attempts: Attempt[]) {
  let previousFailed = false;
  for (const { result, comparison } of attempts) {
    if (result === "current") continue;
    if (comparison !== "identical" && comparison !== "ahead") {
      return {
        previousFailed,
        stop: "This commit is older than or diverges from a deployment. Run the workflow on the latest main.",
      };
    }
    if (result === "success") break;
    if (result === "failed") previousFailed = true;
  }
  if (previousFailed && run.event === "push" && run.attempt === 1) {
    return {
      previousFailed,
      stop: "A deployment failed. Inspect the failed job and migrations, then re-run this job or dispatch the workflow manually.",
    };
  }
  return { previousFailed };
}

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

async function get<T>(path: string, schema: Schema.Decoder<T>): Promise<T> {
  const response = await fetch(
    `https://api.github.com/repos/${required("GITHUB_REPOSITORY")}/${path}`,
    {
      headers: {
        Authorization: `Bearer ${required("GITHUB_TOKEN")}`,
        Accept: "application/vnd.github+json",
      },
    },
  );
  if (!response.ok) throw new Error(`GitHub ${path} returned ${response.status}`);
  return Schema.decodeUnknownSync(schema)(await response.json());
}

const Deployments = Schema.Array(Schema.Struct({ id: Schema.Finite, sha: Schema.String }));
const Statuses = Schema.Array(
  Schema.Struct({ state: Schema.String, log_url: Schema.optionalKey(Schema.String) }),
);
const Comparison = Schema.Struct({ status: Schema.String });

async function history(environment: string, run: Run) {
  const attempts: Attempt[] = [];
  // A rejected stale job also leaves a failed deployment. Keep the ancestry
  // check intact on its re-run by looking back through failures to success.
  async function visit(page: number, remaining: typeof Deployments.Type): Promise<void> {
    const [deployment, ...rest] = remaining;
    if (!deployment) {
      const records = await get(
        `deployments?environment=${environment}&per_page=100&page=${page}`,
        Deployments,
      );
      if (records.length) return visit(page + 1, records);
      return;
    }
    const { id, sha } = deployment;
    const statuses = await get(`deployments/${id}/statuses?per_page=100`, Statuses);
    const result = classify(run, sha, statuses);
    const comparison =
      sha === run.sha
        ? "identical"
        : (await get(`compare/${sha}...${run.sha}?per_page=1`, Comparison)).status;
    attempts.push({ result, comparison });
    if (result !== "success") return visit(page, rest);
  }
  await visit(1, []);
  return attempts;
}
if (import.meta.main) {
  const environment = process.argv[2];
  if (environment !== "staging" && environment !== "production")
    throw new Error("Expected staging or production");
  const run = {
    url: `https://github.com/${required("GITHUB_REPOSITORY")}/actions/runs/${required("GITHUB_RUN_ID")}`,
    sha: required("GITHUB_SHA"),
    event: required("GITHUB_EVENT_NAME"),
    attempt: Number(required("GITHUB_RUN_ATTEMPT")),
  };
  const decision = decide(run, await history(environment, run));
  appendFileSync(required("GITHUB_OUTPUT"), `previous_failed=${decision.previousFailed}\n`);
  if (decision.stop) throw new Error(`${environment}: ${decision.stop}`);
}
