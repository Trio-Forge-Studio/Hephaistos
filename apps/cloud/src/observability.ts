import { telemetryPath } from "@rofoundry/contracts/telemetry";
import { Context, Duration, Effect, Exit, Option } from "effect";
import { FetchHttpClient, Headers, HttpTraceContext } from "effect/http";
import { OtlpExporter, OtlpSerialization, OtlpTracer } from "effect/observability";

export interface TraceEnv {
  ALCHEMY_STAGE?: string;
  AXIOM_TRACES_URL?: string;
  AXIOM_TRACES_DATASET?: string;
  AXIOM_INGEST_TOKEN?: string;
}

export const traceHeaders = (env: TraceEnv) => ({
  "X-Axiom-Dataset": env.AXIOM_TRACES_DATASET ?? "",
  Authorization: `Bearer ${env.AXIOM_INGEST_TOKEN}`,
});

// A path outside this list can hold a token, as `/api/auth/reset-password/<token>` does.
const routes = new Set([
  "/v1/config",
  "/v1/health",
  "/v1/me",
  telemetryPath,
  "/api/auth/change-password",
  "/api/auth/update-user",
  "/api/auth/device",
  "/api/auth/device/approve",
  "/api/auth/device/code",
  "/api/auth/device/deny",
  "/api/auth/device/token",
  "/api/auth/get-session",
  "/api/auth/request-password-reset",
  "/api/auth/reset-password",
  "/api/auth/send-verification-email",
  "/api/auth/sign-in/email",
  "/api/auth/sign-out",
  "/api/auth/sign-up/email",
  "/api/auth/verify-email",
]);

function routeName(path: string) {
  if (routes.has(path)) return path;
  return path.startsWith("/api/auth/") ? "/api/auth/*" : "/*";
}

const exportRequest = Effect.fnUntraced(function* (
  env: TraceEnv,
  url: string,
  request: Request,
  status: number,
  start: number,
  end: number,
) {
  const stage = env.ALCHEMY_STAGE;
  const environment =
    stage === "prod" ? "production" : stage === "staging" ? "staging" : "development";
  const tracer = yield* OtlpTracer.make({
    url,
    headers: traceHeaders(env),
    resource: {
      serviceName: "rofoundry-cloud",
      attributes: { "deployment.environment.name": environment },
    },
    exportInterval: Duration.infinity,
  });
  const route = routeName(new URL(request.url).pathname);
  const parent = HttpTraceContext.w3c(
    Headers.fromInput({ traceparent: request.headers.get("traceparent") ?? "" }),
  );
  const span = tracer.span({
    name: `${request.method} ${route}`,
    kind: "server",
    parent,
    root: Option.isNone(parent),
    sampled: true,
    annotations: Context.empty(),
    links: [],
    startTime: BigInt(start) * 1_000_000n,
  });
  span.attribute("http.request.method", request.method);
  span.attribute("http.route", route);
  span.attribute("http.response.status_code", status);
  span.end(BigInt(end) * 1_000_000n, Exit.void);
});

export function withTracing<Env extends TraceEnv>(
  handle: (request: Request, env: Env) => Promise<Response>,
) {
  return async (request: Request, env: Env, ctx: ExecutionContext) => {
    const url = env.AXIOM_TRACES_URL;
    if (!url) return handle(request, env);

    const start = Date.now();
    let status = 500;
    try {
      const response = await handle(request, env);
      status = response.status;
      return response;
    } finally {
      // Rejected uploads must not generate a second path to ingest spans.
      const rejectedUpload =
        status >= 400 && status < 500 && new URL(request.url).pathname === telemetryPath;
      if (!rejectedUpload) {
        ctx.waitUntil(
          exportRequest(env, url, request, status, start, Date.now()).pipe(
            Effect.scoped,
            Effect.provide([
              FetchHttpClient.layer,
              OtlpSerialization.layerJson,
              OtlpExporter.layerFlusher,
            ]),
            Effect.runPromiseExit,
          ),
        );
      }
    }
  };
}
