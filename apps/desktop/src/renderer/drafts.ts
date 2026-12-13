import type {
  ProjectId,
  Provider,
  Thread,
  ThreadId,
  TurnInput,
  TurnOptions,
} from "@hephaistos/contracts";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

export type DraftKey = ThreadId | `draft:${ProjectId}`;
export type Selection = Thread | "draft" | undefined;
type Setup = { provider: Provider; settings?: TurnOptions };
export type ProjectView = "agents" | "assets" | "game";
export const projectView = Atom.family((_id: ProjectId | undefined) =>
  Atom.make<ProjectView>("agents").pipe(Atom.keepAlive),
);

export const selectedThread = Atom.family((_id: ProjectId) =>
  Atom.make<Selection>(undefined).pipe(Atom.keepAlive),
);
export const draftSetup = Atom.family((_id: ProjectId) =>
  Atom.make<Setup>({ provider: "claude" }).pipe(Atom.keepAlive),
);
export const turnSettings = Atom.family((_id: ThreadId) =>
  Atom.make<TurnOptions | undefined>(undefined).pipe(Atom.keepAlive),
);

export function acceptStartedThread(
  registry: AtomRegistry.AtomRegistry,
  thread: Thread,
  input: TurnInput,
) {
  const { projectId } = thread;
  const draft = draftMessage(`draft:${projectId}`);
  if (registry.get(draft) === input.prompt) registry.set(draft, undefined);
  registry.set(turnSettings(thread.id), registry.get(draftSetup(projectId)).settings);
  registry.set(draftSetup(projectId), { provider: thread.provider });
  const selection = selectedThread(projectId);
  if (registry.get(selection) === "draft") registry.set(selection, thread);
}

export function currentThread(threads: readonly Thread[], selected: Selection) {
  if (selected === "draft") return undefined;
  if (!selected) return threads.at(-1);
  return threads.find((thread) => thread.id === selected.id) ?? selected;
}

const drafts = Atom.make(() => new Map<DraftKey, string>()).pipe(Atom.keepAlive);

export const draftMessage = Atom.family((key: DraftKey) =>
  Atom.writable<string | undefined, string | undefined>(
    (get) => get.once(drafts).get(key),
    (ctx, message) => {
      const messages = ctx.get(drafts);
      if (message === undefined) messages.delete(key);
      else messages.set(key, message);
      ctx.setSelf(message);
    },
  ),
);
