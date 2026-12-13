import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";

const pending = Atom.make(() => new Map<string, string | null>()).pipe(Atom.keepAlive);
export const workspaceSaveFailed = Atom.make(false).pipe(Atom.keepAlive);

export function readWorkspaceValue<A>(
  key: string,
  schema: Schema.Decoder<A>,
  changes?: ReadonlyMap<string, string | null>,
) {
  try {
    const saved = changes?.has(key)
      ? changes.get(key)
      : globalThis.window?.localStorage.getItem(key);
    if (saved == null) return undefined;
    return Option.getOrUndefined(Schema.decodeOption(Schema.fromJsonString(schema))(saved));
  } catch {
    return undefined;
  }
}

export function workspaceValue<A>(key: string, schema: Schema.Decoder<A>, load = true) {
  return Atom.writable<A | undefined, A | undefined>(
    (get) => (load ? readWorkspaceValue(key, schema, get.once(pending)) : undefined),
    (ctx, value) => {
      ctx.setSelf(value);
      const changes = ctx.get(pending);
      const data = value === undefined ? null : JSON.stringify(value);
      try {
        if (data === null) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, data);
        changes.delete(key);
      } catch {
        changes.set(key, data);
      }
      ctx.set(workspaceSaveFailed, changes.size > 0);
    },
  );
}
