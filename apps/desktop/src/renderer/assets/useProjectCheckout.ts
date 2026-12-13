import { useAtom, useAtomValue } from "@effect/atom-react";
import type { ProjectId, ThreadId } from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { threadsAtom } from "../atoms.ts";

const mapSelection = Atom.family((_id: ProjectId) =>
  Atom.make<ThreadId | "project">("project").pipe(Atom.keepAlive),
);

export function useProjectCheckout(projectId: ProjectId) {
  const [selected, select] = useAtom(mapSelection(projectId));
  const list = useAtomValue(threadsAtom(projectId));
  const threads = AsyncResult.getOrElse(list, () => []);
  const thread = threads.find(({ id }) => id === selected);
  return { list, threads, thread, select };
}
