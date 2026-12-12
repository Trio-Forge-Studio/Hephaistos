import type { ThreadId } from "@hephaistos/contracts";
import * as Atom from "effect/reactivity/Atom";

const drafts = Atom.make(() => new Map<ThreadId, string>()).pipe(Atom.keepAlive);

export const draftMessage = Atom.family((threadId: ThreadId) =>
  Atom.writable<string | undefined, string | undefined>(
    (get) => get.once(drafts).get(threadId),
    (ctx, message) => {
      const messages = ctx.get(drafts);
      if (message === undefined) messages.delete(threadId);
      else messages.set(threadId, message);
      ctx.setSelf(message);
    },
  ),
);
