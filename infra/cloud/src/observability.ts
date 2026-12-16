import { Context, Duration, Effect, Exit, Option } from "effect";
import { FetchHttpClient, Headers, HttpTraceContext } from "effect/http";
import { OtlpExporter, OtlpSerialization, OtlpTracer } from "effect/observability";

export interface TraceEnv {
  ALCHEMY_STAGE?: string;
  AXIOM_TRACES_URL?: string;
  AXIOM_TRACES_DATASET?: string;
  AXIOM_INGEST_TOKEN?: string;
}

function routeName(path: string) {
  switch (path) {
    case "/device":
    case "/reset-password":
    case "/v1/health":
    case "/v1/me":
      return path;
    default:
      return path.startsWith("/api/auth/") ? "/api/auth/*" : "/*";
  }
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
    headers: {
      "X-Axiom-Dataset": env.AXIOM_TRACES_DATASET,
      Authorization: `Bearer ${env.AXIOM_INGEST_TOKEN}`,
    },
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
      // Closing this request's scope drains the exporter, even if the isolate goes idle.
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
  };
}
