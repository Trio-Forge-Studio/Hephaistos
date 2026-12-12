import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { eq } from "drizzle-orm";
import { Project, ProjectError, type ProjectId, type ProjectSettings } from "@hephaistos/contracts";
import { Database } from "../persistence/Database.ts";
import { projects } from "../persistence/schema.ts";

const decodeProjects = Schema.decodeUnknownEffect(Schema.Array(Project));

export class ProjectStore extends Context.Service<
  ProjectStore,
  {
    readonly update: (
      id: ProjectId,
      settings: ProjectSettings,
    ) => Effect.Effect<void, ProjectError>;
    readonly register: (project: Project) => Effect.Effect<void, ProjectError>;
    /** Oldest first. */
    readonly list: Effect.Effect<ReadonlyArray<Project>>;
  }
>()("@hephaistos/server/projects/ProjectStore") {
  static readonly layer = Layer.effect(
    ProjectStore,
    Effect.gen(function* () {
      const database = yield* Database;

      const list = database
        .select()
        .from(projects)
        .orderBy(projects.createdAt, projects.id)
        .pipe(Effect.flatMap(decodeProjects), Effect.orDie, Effect.withSpan("ProjectStore.list"));

      const register = (project: Project) =>
        database
          .insert(projects)
          .values(project)
          .pipe(
            Effect.asVoid,
            Effect.mapError(
              () =>
                new ProjectError({
                  reason:
                    "Could not register the project. Check whether this folder already belongs to a game.",
                }),
            ),
          );
      const update = Effect.fn("ProjectStore.update")(function* (
        id: ProjectId,
        settings: ProjectSettings,
      ) {
        if (!Object.keys(settings).length)
          return yield* new ProjectError({ reason: "Choose a project setting to change." });
        const [saved] = yield* database
          .update(projects)
          .set(settings)
          .where(eq(projects.id, id))
          .returning({ id: projects.id })
          .pipe(
            Effect.mapError(() => new ProjectError({ reason: "Could not save project settings." })),
          );
        if (!saved) return yield* new ProjectError({ reason: "This project no longer exists." });
        return undefined;
      });
      return ProjectStore.of({ list, register, update });
    }),
  );
}
