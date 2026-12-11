import type { NewProject } from "@hephaistos/contracts";
import { connect } from "@hephaistos/contracts/client";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";

import { DesktopBootstrap } from "../shared/bootstrap.ts";

declare global {
  interface Window {
    readonly hephaistos: {
      readonly chooseFolder: () => Promise<string | undefined>;
      readonly bootstrap: () => Promise<unknown>;
    };
  }
}

class BootstrapError extends Schema.TaggedError<BootstrapError>()("BootstrapError", {
  cause: Schema.Defect(),
}) {}

const makeClient = Effect.gen(function* () {
  const { connection, ...desktop } = yield* Effect.tryPromise({
    try: () => window.hephaistos.bootstrap(),
    catch: (cause) => new BootstrapError({ cause }),
  }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(DesktopBootstrap)));
  return { client: yield* connect(connection), desktop };
});

export class Session extends Context.Service<Session, Effect.Success<typeof makeClient>>()(
  "@hephaistos/desktop/renderer/Session",
) {
  static readonly layer = Layer.effect(Session, makeClient);
}

export const runtime = Atom.runtime(Session.layer);

export const appInfoAtom = runtime.atom(
  Effect.gen(function* () {
    const { client, desktop } = yield* Session;
    return { ...desktop, ...(yield* client.serverInfo()) };
  }),
);

export const projectsAtom = runtime.atom(Session.use(({ client }) => client.listProjects()));

export const createProjectAtom = runtime.fn((input: NewProject) =>
  Session.use(({ client }) => client.createProject(input)),
);
