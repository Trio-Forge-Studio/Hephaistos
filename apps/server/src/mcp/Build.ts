import { syncBuild } from "../wsl/LinuxStudio.ts";
import { execFile } from "node:child_process";

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as Toolchain from "../toolchain/Toolchain.ts";

const position = { line: Schema.Int, column: Schema.Int };
const diagnostic = { message: Schema.String, code: Schema.optionalKey(Schema.String) };
const lintReport = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      number_of_files: Schema.Int,
      diagnostics: Schema.Array(
        Schema.Struct({
          ...diagnostic,
          filename: Schema.String,
          labels: Schema.Array(Schema.Struct({ span: Schema.Struct(position) })),
        }),
      ),
    }),
  ),
);
const compiled = Schema.Struct({
  errors: Schema.Int,
  diagnostics: Schema.Array(
    Schema.Struct({
      ...diagnostic,
      file: Schema.optionalKey(Schema.String),
      line: Schema.optionalKey(Schema.Int),
      column: Schema.optionalKey(Schema.Int),
      severity: Schema.String,
    }),
  ),
});
const compileReport = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ ok: Schema.Literal(true), data: compiled }),
      Schema.Struct({ ok: Schema.Literal(false), error: Schema.Struct({ details: compiled }) }),
    ]),
  ),
);

const execute = (
  tools: Effect.Success<ReturnType<typeof Toolchain.prepare>>,
  cwd: string,
  args: string[],
) =>
  Effect.callback<{ stdout: string; success: boolean }>((resume, signal) => {
    execFile(
      tools.bun,
      args,
      { cwd, env: tools.env, windowsHide: true, timeout: 180_000, signal },
      (error, stdout) => resume(Effect.succeed({ stdout: stdout.trim(), success: error === null })),
    );
  });

export const build = Effect.fn("Build.build")(function* (dataDirectory: string, folder: string) {
  const tools = yield* Toolchain.prepare(dataDirectory, folder);
  const lint = yield* execute(tools, folder, [
    "x",
    "--no-install",
    "oxlint",
    "--config",
    ".oxlintrc.json",
    "--deny-warnings",
    "--format",
    "json",
    "src",
  ]);
  const report = yield* lintReport(lint.stdout);
  const compile = yield* execute(tools, folder, ["x", "forge", "compile", "--json"]);
  const result = yield* compileReport(compile.stdout.split("\n").at(-1));
  const data = result.ok ? result.data : result.error.details;
  const errors: Schema.JsonObject[] = [
    ...report.diagnostics.map(({ filename, labels, ...issue }) => ({
      stage: "lint",
      file: filename,
      ...labels[0]?.span,
      ...issue,
    })),
    ...data.diagnostics
      .filter((d) => d.severity === "error")
      .map((issue) => Object.assign({ stage: "compile" }, issue)),
  ];
  if (report.number_of_files === 0 || (!lint.success && !report.diagnostics.length))
    errors.push({ stage: "lint", message: "Lint failed or found no source files." });
  if (
    (!compile.success || !result.ok || data.errors > 0) &&
    !errors.some((e) => e.stage === "compile")
  )
    errors.push({ stage: "compile", message: "Compilation failed without a diagnostic." });
  if (!errors.length)
    yield* Effect.tryPromise({
      try: () => syncBuild(folder),
      catch: () =>
        new Toolchain.ToolchainError({
          message: "Studio sync failed. Check the build and reopen Studio.",
        }),
    });
  return {
    isError: errors.length > 0,
    structuredContent: { ok: errors.length === 0, filesLinted: report.number_of_files, errors },
  };
});
