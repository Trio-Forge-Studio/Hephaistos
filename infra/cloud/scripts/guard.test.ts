import { expect, test } from "vitest";
import { classify, decide } from "./guard.ts";

const run = {
  url: "https://github.com/org/repo/actions/runs/42",
  sha: "abc",
  event: "push",
  attempt: 1,
};
const success = { result: "success", comparison: "ahead" } as const;
const failed = { result: "failed", comparison: "identical" } as const;

test("the first deployment needs no predecessor", () => {
  expect(decide(run, [])).toEqual({ previousFailed: false });
});

test("success at an ancestor permits deployment even after GitHub marks it inactive", () => {
  expect(
    classify(run, "old", [{ state: "inactive" }, { state: "success" }, { state: "in_progress" }]),
  ).toBe("success");
  expect(decide(run, [success, failed])).toEqual({ previousFailed: false });
});

test.each(["failure", "error"])("%s halts a first push attempt even at the same SHA", (state) => {
  expect(classify(run, run.sha, [{ state }, { state: "in_progress" }])).toBe("failed");
  expect(decide(run, [failed, success]).stop).toContain("re-run");
});

test("a re-run ignores its own in-progress record but keeps its earlier failed job", () => {
  const log_url = run.url + "/job/23";
  const result = classify(run, run.sha, [{ state: "in_progress", log_url }]);
  expect(result).toBe("current");
  expect(classify(run, run.sha, [{ state: "failure", log_url }])).toBe("failed");
  expect(decide({ ...run, attempt: 2 }, [{ result, comparison: "identical" }, failed])).toEqual({
    previousFailed: true,
  });
});

test("manual dispatch permits recovery and requests smoke checks", () => {
  expect(decide({ ...run, event: "workflow_dispatch" }, [failed])).toEqual({
    previousFailed: true,
  });
});

test.each(["behind", "diverged"])(
  "a %s commit cannot replace a success even by hand",
  (comparison) => {
    expect(
      decide({ ...run, event: "workflow_dispatch" }, [{ ...success, comparison }]).stop,
    ).toContain("older");
  },
);

test("an older queued job cannot replace a live commit that failed smoke checks, even on retry", () => {
  const live = { ...failed, comparison: "behind" };
  expect(decide(run, [live, success]).stop).toContain("older");
  expect(decide({ ...run, attempt: 2 }, [failed, live, success]).stop).toContain("older");
});

test.each(["waiting", "pending", "queued", "in_progress"])(
  "another job's %s status counts for ancestry and cannot hide a failure",
  (state) => {
    const result = classify(run, run.sha, [{ state, log_url: run.url + "0/job/23" }]);
    expect(result).toBe("unfinished");
    expect(decide(run, [{ result, comparison: "ahead" }, failed]).stop).toContain("re-run");
    expect(decide(run, [{ result, comparison: "behind" }]).stop).toContain("older");
  },
);

test("missing history or inactive alone cannot prove success", () => {
  expect(classify(run, "old", [])).toBe("failed");
  expect(classify(run, "old", [{ state: "inactive" }])).toBe("failed");
});
