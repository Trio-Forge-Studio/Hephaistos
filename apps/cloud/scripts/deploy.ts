import { appendFile } from "node:fs/promises";
import * as Alchemist from "alchemy/Alchemist";
import { Cause, Effect, Exit, Logger } from "effect";
import stack, { deployed, invalidStage, preview } from "../alchemy.run.ts";

export const deploy = Effect.fn("deploy")(function* (command: "plan" | "apply", force = false) {
  const stage = process.env.ALCHEMY_STAGE;
  if (!stage) return yield* Effect.fail(invalidStage);
  const plan = yield* Alchemist.plan({
    operation: "deploy",
    stack,
    stage,
    dev: !deployed(stage) && !preview(stage),
    force,
  });
  const changed = Alchemist.hasChanges(plan);
  const applied = command === "apply" && (changed || force);
  const output = applied ? yield* Alchemist.apply(plan) : undefined;
  const file = process.env.GITHUB_OUTPUT;
  if (file) yield* Effect.promise(() => appendFile(file, `changed=${changed}\n`));
  return { changed, applied, url: output?.url };
});

if (import.meta.main) {
  const [command, flag, ...rest] = process.argv.slice(2);
  if (
    (command !== "plan" && command !== "apply") ||
    rest.length ||
    (flag !== undefined && (command !== "apply" || flag !== "--force"))
  ) {
    console.error("Usage: deploy.ts plan | apply [--force]");
    process.exitCode = 1;
  } else {
    const result = await Effect.runPromiseExit(
      deploy(command, flag === "--force").pipe(
        Effect.scoped,
        Effect.provide([Alchemist.layer(), Logger.layer([])]),
      ),
    );
    if (Exit.isFailure(result)) {
      const error = Cause.squash(result.cause);
      console.error(
        error === invalidStage
          ? invalidStage.cause.message
          : `Cloud ${command} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      process.exitCode = 1;
    } else {
      console.log(
        `Cloud ${command}: ${result.value.applied ? "applied" : result.value.changed ? "changes found" : "no changes"}`,
      );
    }
  }
}
