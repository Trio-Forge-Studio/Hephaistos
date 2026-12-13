import { join } from "node:path";
import * as Effect from "effect/Effect";
import { KeyError, keySlot } from "../app/EncryptedKeys.ts";

export { KeyError };
interface Project {
  readonly dataDirectory: string;
  readonly projectId: string;
}

const projectKey = ({ dataDirectory, projectId }: Project) =>
  keySlot(join(dataDirectory, "publishing"), projectId);
const failure = () =>
  new KeyError({
    message: "Cannot read the project key. Check secure storage or enter an Open Cloud key.",
  });

export const writeKey = Effect.fnUntraced(function* (input: Project & { readonly apiKey: string }) {
  if (!/^[!-~]+$/.test(input.apiKey))
    return yield* new KeyError({ message: "Enter a valid Open Cloud key." });
  return yield* projectKey(input).write(input.apiKey).pipe(Effect.mapError(failure));
});

export const readKey = Effect.fnUntraced(function* (input: Project) {
  const value = yield* projectKey(input).read.pipe(Effect.mapError(failure));
  return value ?? (yield* failure());
});
