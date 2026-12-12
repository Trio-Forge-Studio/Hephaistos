import { expect, it } from "vitest";
import { decide, type Reason } from "./Verdict.ts";

const reason = (code: Reason["code"]): Reason => ({ code, message: code });
const failures = [reason("expectation-false"), reason("script-error")];

it("passes only when there are no reasons", () => {
  expect(decide([])).toBe("PASS");
  for (const failure of failures) expect(decide([failure])).toBe("FAIL");
});

it("discards failures observed in an invalid session or build", () => {
  for (const invalid of [
    "scenario-invalid",
    "queue-failed",
    "foreign-studio",
    "studio-updating",
    "session-failed",
    "build-has-errors",
    "tools-not-connected",
    "place-not-current-build",
    "build-changed-during-replay",
    "playtest-did-not-start",
  ] as const) {
    expect(decide([reason(invalid)])).toBe("INCONCLUSIVE");
    for (const failure of failures) {
      expect(decide([failure, reason(invalid)])).toBe("INCONCLUSIVE");
      expect(decide([reason(invalid), failure])).toBe("INCONCLUSIVE");
    }
  }
});

it("preserves observed failures even when steps, logs or cleanup are incomplete", () => {
  for (const incomplete of [
    "step-did-not-finish",
    "studio-tool-failed",
    "consoles-not-read",
    "playtest-did-not-stop",
    "studio-did-not-close",
  ] as const) {
    expect(decide([reason(incomplete)])).toBe("INCONCLUSIVE");
    for (const failure of failures) {
      expect(decide([failure, reason(incomplete)])).toBe("FAIL");
      expect(decide([reason(incomplete), failure])).toBe("FAIL");
    }
  }
});
