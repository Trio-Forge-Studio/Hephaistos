import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { safeStorage } from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class KeyError extends Schema.TaggedError<KeyError>()("KeyError", {
  message: Schema.String,
}) {}

const failure = () => new KeyError({ message: "Could not access encrypted key storage." });
const securely = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: failure });
const optional = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      cause instanceof Error && "code" in cause && cause.code === "ENOENT" ? null : failure(),
  }).pipe(
    Effect.catchIf(
      (error) => error === null,
      () => Effect.succeed(null),
    ),
  );

export function keySlot(directory: string, identity: string) {
  const id = createHash("sha256").update(identity).digest("hex");
  const path = join(directory, id);
  const check = securely(() => safeStorage.isAsyncEncryptionAvailable()).pipe(
    Effect.flatMap((available) => (identity && available ? Effect.void : Effect.fail(failure()))),
  );
  const read = Effect.gen(function* () {
    const encrypted = yield* optional(() => readFile(path));
    if (encrypted === null) return null;
    yield* check;
    const { result } = yield* securely(() => safeStorage.decryptStringAsync(encrypted));
    if (!result.startsWith(id + "\n")) return yield* failure();
    const key = result.slice(id.length + 1);
    if (!/^[!-~]+$/.test(key)) return yield* failure();
    return key;
  });
  const write = Effect.fnUntraced(function* (apiKey: string) {
    yield* check;
    if (!/^[!-~]+$/.test(apiKey)) return yield* failure();
    const encrypted = yield* securely(() => safeStorage.encryptStringAsync(id + "\n" + apiKey));
    yield* securely(() => mkdir(directory, { recursive: true }));
    const temporary = join(directory, randomUUID());
    yield* securely(() => writeFile(temporary, encrypted, { flag: "wx", mode: 0o600 }));
    return yield* securely(() => rename(temporary, path)).pipe(
      Effect.ensuring(securely(() => rm(temporary, { force: true })).pipe(Effect.ignore)),
    );
  });
  return {
    read,
    write,
    exists: optional(() => stat(path)).pipe(Effect.map((value) => value !== null)),
    remove: securely(() => rm(path, { force: true })),
  };
}
