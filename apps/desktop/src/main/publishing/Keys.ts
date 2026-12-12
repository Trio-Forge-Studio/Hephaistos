import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { safeStorage } from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class KeyError extends Schema.TaggedError<KeyError>()("KeyError", {
  message: Schema.String,
}) {}

interface Project {
  readonly dataDirectory: string;
  readonly projectId: string;
}

const failure = () =>
  new KeyError({
    message: "Cannot access the staging API key. Check secure storage and save the key again.",
  });
const securely = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: failure });

const location = Effect.fnUntraced(function* ({ dataDirectory, projectId }: Project) {
  if (!projectId || !(yield* securely(() => safeStorage.isAsyncEncryptionAvailable())))
    return yield* failure();
  const directory = join(dataDirectory, "publishing");
  const id = createHash("sha256").update(projectId).digest("hex");
  return { directory, id, path: join(directory, id) };
});

export const writeKey = Effect.fnUntraced(function* (input: Project & { readonly apiKey: string }) {
  const { directory, id, path } = yield* location(input);
  if (!/^[!-~]+$/.test(input.apiKey))
    return yield* new KeyError({ message: "Enter a valid staging API key." });
  const encrypted = yield* securely(() => safeStorage.encryptStringAsync(id + "\n" + input.apiKey));
  yield* securely(() => mkdir(directory, { recursive: true }));
  const temporary = join(directory, randomUUID());
  yield* securely(() => writeFile(temporary, encrypted, { flag: "wx", mode: 0o600 }));
  return yield* securely(() => rename(temporary, path)).pipe(
    Effect.ensuring(securely(() => rm(temporary, { force: true })).pipe(Effect.ignore)),
  );
});

export const readKey = Effect.fnUntraced(function* (input: Project) {
  const { id, path } = yield* location(input);
  const encrypted = yield* securely(() => readFile(path));
  const { result } = yield* securely(() => safeStorage.decryptStringAsync(encrypted));
  if (!result.startsWith(id + "\n")) return yield* failure();
  return result.slice(id.length + 1);
});
