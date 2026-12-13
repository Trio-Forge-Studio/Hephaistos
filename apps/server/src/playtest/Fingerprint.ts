import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

import * as Schema from "effect/Schema";

export type ScriptHash = {
  path: readonly string[];
  className: string;
  sha256: string;
};

class FingerprintError extends Schema.TaggedError<FingerprintError>()("FingerprintError", {
  message: Schema.String,
}) {}

const decodeNode = Schema.decodeUnknownSync(
  Schema.Struct({
    name: Schema.NonEmptyString,
    className: Schema.NonEmptyString,
    filePaths: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
    children: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  }),
);

function checkPath(folder: string, file: string) {
  const path = relative(folder, file);
  if (isAbsolute(path) || path === ".." || path.startsWith(`..${sep}`))
    throw new FingerprintError({ message: "Rojo source escapes the game folder." });
}

export async function fingerprint(folder: string, rojo: string): Promise<readonly ScriptHash[]> {
  const root = await realpath(folder);
  const { stdout } = await promisify(execFile)(rojo, ["sourcemap", "default.project.json"], {
    cwd: root,
    timeout: 30_000,
    windowsHide: true,
  });
  const game = decodeNode(JSON.parse(stdout));
  if (game.className !== "DataModel")
    throw new FingerprintError({ message: "Rojo sourcemap needs a DataModel root." });

  const scripts: { path: string[]; className: string; source: string }[] = [];
  function visit(nodes: readonly unknown[], parent: readonly string[]) {
    const names = new Set<string>();
    for (const child of nodes) {
      const { name, className, filePaths, children } = decodeNode(child);
      const path = [...parent, name];
      if (names.has(name))
        throw new FingerprintError({ message: `Duplicate Rojo path ${JSON.stringify(path)}.` });
      names.add(name);
      if (["Script", "LocalScript", "ModuleScript"].includes(className)) {
        const files = filePaths?.filter((file) => /\.luau?$/.test(file)) ?? [];
        const file = files[0];
        if (!file || files.length !== 1)
          throw new FingerprintError({
            message: `Script ${JSON.stringify(path)} needs exactly one Luau source file.`,
          });
        const source = resolve(root, file);
        checkPath(root, source);
        scripts.push({ path, className, source });
      } else if (!children?.length) {
        throw new FingerprintError({ message: `Incomplete Rojo path ${JSON.stringify(path)}.` });
      }
      if (children) visit(children, path);
    }
  }
  visit(game.children ?? [], []);
  if (!scripts.length) throw new FingerprintError({ message: "Rojo found no scripts." });
  const hashes = await Promise.all(
    scripts.map(async ({ path, className, source }) => {
      const canonical = await realpath(source);
      checkPath(root, canonical);
      const text = await readFile(canonical, "utf8");
      const sha256 = createHash("sha256").update(text.replaceAll("\r\n", "\n")).digest("hex");
      return { pathKey: JSON.stringify(path), hash: { path, className, sha256 } };
    }),
  );
  hashes.sort((a, b) => (a.pathKey < b.pathKey ? -1 : 1));
  return hashes.map(({ hash }) => hash);
}

export function mismatches(
  expected: readonly ScriptHash[],
  actual: readonly ScriptHash[],
  allowExtra: boolean,
): string[] {
  const differences: string[] = [];
  const observed = new Map<string, ScriptHash>();
  for (const script of actual) {
    const path = JSON.stringify(script.path);
    if (observed.has(path)) differences.push(`Duplicate script ${path}.`);
    observed.set(path, script);
  }
  for (const script of expected) {
    const path = JSON.stringify(script.path);
    const found = observed.get(path);
    if (!found) differences.push(`Missing script ${path}.`);
    else {
      if (found.className !== script.className)
        differences.push(`Expected ${script.className} at ${path}, found ${found.className}.`);
      if (found.sha256 !== script.sha256) differences.push(`Source hash differs at ${path}.`);
    }
    observed.delete(path);
  }
  if (!allowExtra) for (const path of observed.keys()) differences.push(`Extra script ${path}.`);
  return differences;
}
