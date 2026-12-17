import * as Axiom from "@alchemy.run/axiom";
import * as Output from "alchemy/Output";
import { Config, Effect } from "effect";

const status = "toint(['attributes.http.response.status_code'])";
const route = "['attributes.http.route']";
const emailFailure = `${status} == 502 and ${route} in ("/api/auth/sign-up/email", "/api/auth/send-verification-email", "/api/auth/request-password-reset")`;
const telemetryFailure = `${status} >= 500 and ${route} == "/v1/telemetry"`;

export function monitorPlan(stage: string, dataset: string | Output.Output<string>) {
  if (stage !== "prod") return [];

  const threshold = (id: string, name: string, filter: string) => {
    const query = (source: string) =>
      [`['${source}']`, `| where kind == "server" and ${filter}`, "| summarize count()"].join("\n");
    return {
      id,
      name,
      type: "Threshold" as const,
      aplQuery: typeof dataset === "string" ? query(dataset) : Output.map(dataset, query),
      operator: "Above" as const,
      threshold: 0,
      intervalMinutes: 1,
      rangeMinutes: 5,
      triggerFromNRuns: 1,
      alertOnNoData: false,
    };
  };
  return [
    // The other two name their failures, so one failure raises one alert.
    threshold(
      "WorkerErrors",
      "Worker errors",
      `${status} >= 500 and not (${emailFailure}) and not (${telemetryFailure})`,
    ),
    threshold("EmailFailures", "Email sends failing", emailFailure),
    threshold("TelemetryFailures", "Telemetry route failing", telemetryFailure),
  ];
}

export const declareMonitors = Effect.fnUntraced(function* (
  stage: string,
  dataset: Output.Output<string>,
) {
  const monitors = monitorPlan(stage, dataset);
  if (!monitors.length) return;
  const notifier = yield* Config.String("AXIOM_NOTIFIER_ID").pipe(Config.withDefault(""));
  for (const { id, ...monitor } of monitors) {
    yield* Axiom.Monitor(id, { ...monitor, notifierIds: notifier.trim() ? [notifier.trim()] : [] });
  }
});
