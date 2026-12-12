const priority = {
  "scenario-invalid": "invalid",
  "queue-failed": "invalid",
  "foreign-studio": "invalid",
  "studio-updating": "invalid",
  "session-failed": "invalid",
  "build-has-errors": "invalid",
  "tools-not-connected": "invalid",
  "place-not-current-build": "invalid",
  "build-changed-during-replay": "invalid",
  "playtest-did-not-start": "invalid",
  "expectation-false": "failure",
  "script-error": "failure",
  "step-did-not-finish": "incomplete",
  "studio-tool-failed": "incomplete",
  "consoles-not-read": "incomplete",
  "playtest-did-not-stop": "incomplete",
  "studio-did-not-close": "incomplete",
} as const;

export type Reason = { code: keyof typeof priority; message: string; step?: string };

export function decide(reasons: readonly Reason[]): "PASS" | "FAIL" | "INCONCLUSIVE" {
  if (reasons.length === 0) return "PASS";
  if (reasons.some(({ code }) => priority[code] === "invalid")) return "INCONCLUSIVE";
  return reasons.some(({ code }) => priority[code] === "failure") ? "FAIL" : "INCONCLUSIVE";
}
