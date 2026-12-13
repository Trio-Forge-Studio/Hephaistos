import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { eq } from "drizzle-orm";
import {
  Project,
  ProjectArtwork,
  ProjectError,
  type ProjectId,
  type ProjectSettings,
} from "@hephaistos/contracts";
import { Database } from "../persistence/Database.ts";
import { projectArtwork, projects } from "../persistence/schema.ts";

const decodeProjects = Schema.decodeUnknownEffect(Schema.Array(Project));

export class ProjectStore extends Context.Service<
  ProjectStore,
  {
    readonly update: (
      id: ProjectId,
      settings: ProjectSettings,
    ) => Effect.Effect<void, ProjectError>;
    readonly register: (project: Project) => Effect.Effect<void, ProjectError>;
    readonly getArtwork: (id: ProjectId) => Effect.Effect<ProjectArtwork, ProjectError>;
    readonly updateArtwork: (
      id: ProjectId,
      artwork: ProjectArtwork,
    ) => Effect.Effect<void, ProjectError>;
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
        const { defaultModel, ...fields } = settings;
        const [saved] = yield* database
          .update(projects)
          .set({
            ...fields,
            ...(defaultModel !== undefined && {
              defaultModel: defaultModel?.model ?? null,
              defaultProvider: defaultModel?.provider ?? null,
              defaultEffort: defaultModel?.effort ?? null,
            }),
          })
          .where(eq(projects.id, id))
          .returning({ id: projects.id })
          .pipe(
            Effect.mapError(() => new ProjectError({ reason: "Could not save project settings." })),
          );
        if (!saved) return yield* new ProjectError({ reason: "This project no longer exists." });
        return undefined;
      });

      const getArtwork = Effect.fn("ProjectStore.getArtwork")(function* (id: ProjectId) {
        const [row] = yield* database
          .select({
            kind: projectArtwork.kind,
            image: projectArtwork.image,
            hidden: projectArtwork.hidden,
          })
          .from(projects)
          .leftJoin(projectArtwork, eq(projects.id, projectArtwork.projectId))
          .where(eq(projects.id, id))
          .pipe(
            Effect.mapError(() => new ProjectError({ reason: "Could not load project artwork." })),
          );
        if (!row) return yield* new ProjectError({ reason: "This project no longer exists." });
        return yield* Schema.decodeUnknownEffect(ProjectArtwork)({
          kind: row.kind ?? "none",
          image: row.image,
          hidden: row.hidden ?? false,
        }).pipe(
          Effect.mapError(() => new ProjectError({ reason: "The saved artwork is invalid." })),
        );
      });

      const updateArtwork = (projectId: ProjectId, artwork: ProjectArtwork) =>
        database
          .insert(projectArtwork)
          .values({ projectId, ...artwork })
          .onConflictDoUpdate({ target: projectArtwork.projectId, set: artwork })
          .pipe(
            Effect.asVoid,
            Effect.mapError(() => new ProjectError({ reason: "Could not save project artwork." })),
          );
      return ProjectStore.of({ list, register, update, getArtwork, updateArtwork });
    }),
  );
}
