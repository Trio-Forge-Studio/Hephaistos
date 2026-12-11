import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { Project } from "../../shared/contract.ts";
import { Database } from "../persistence/Database.ts";
import { projects } from "../persistence/schema.ts";

const decodeProjects = Schema.decodeUnknownEffect(Schema.Array(Project));

export class ProjectStore extends Context.Service<
  ProjectStore,
  {
    /** Oldest first. */
    readonly list: Effect.Effect<ReadonlyArray<Project>>;
  }
>()("@hephaistos/desktop/projects/ProjectStore") {
  static readonly layer = Layer.effect(
    ProjectStore,
    Effect.gen(function* () {
      const database = yield* Database;

      const list = database
        .select()
        .from(projects)
        .orderBy(projects.createdAt, projects.id)
        .pipe(Effect.flatMap(decodeProjects), Effect.orDie, Effect.withSpan("ProjectStore.list"));

      return ProjectStore.of({ list });
    }),
  );
}
