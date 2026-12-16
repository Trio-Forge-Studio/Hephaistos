import { expect, test } from "vitest";
import { monitorPlan } from "./src/monitoring.ts";

test("only production uses the organization's three monitors", () => {
  expect(monitorPlan("staging", "rofoundry-traces-staging")).toEqual([]);
  expect(monitorPlan("dev_local", "local")).toEqual([]);
  const monitors = monitorPlan("prod", "rofoundry-traces-prod");
  expect(monitors).toHaveLength(3);
  for (const monitor of monitors) {
    expect(monitor).toMatchObject({
      type: "Threshold",
      operator: "Above",
      threshold: 0,
      intervalMinutes: 1,
      rangeMinutes: 5,
      triggerFromNRuns: 1,
      alertOnNoData: false,
    });
  }
  expect(monitors.map(({ aplQuery }) => aplQuery)).toEqual([
    `['rofoundry-traces-prod']
| where kind == "server" and toint(['attributes.http.response.status_code']) >= 500 and not (toint(['attributes.http.response.status_code']) == 502 and ['attributes.http.route'] in ("/api/auth/sign-up/email", "/api/auth/send-verification-email", "/api/auth/request-password-reset")) and not (toint(['attributes.http.response.status_code']) >= 500 and ['attributes.http.route'] == "/v1/telemetry")
| summarize count()`,
    `['rofoundry-traces-prod']
| where kind == "server" and toint(['attributes.http.response.status_code']) == 502 and ['attributes.http.route'] in ("/api/auth/sign-up/email", "/api/auth/send-verification-email", "/api/auth/request-password-reset")
| summarize count()`,
    `['rofoundry-traces-prod']
| where kind == "server" and toint(['attributes.http.response.status_code']) >= 500 and ['attributes.http.route'] == "/v1/telemetry"
| summarize count()`,
  ]);
});
