import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import * as Schema from "effect/Schema";
import { WslError } from "./Setup.ts";

export const roots = ["out", "include", "map", "node_modules/@rbxts", "node_modules/@flamework"];
const supported = /\.(?:lua|luau|json|txt|rbxm|rbxmx|csv|toml)$/i;
const validPart = (s: string) =>
  s.length > 0 && !/[. ]$|[<>:"\\|?*\p{Cc}]|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/iu.test(s);
export function validPath(path: string) {
  return (
    roots.some((r) => path.startsWith(r + "/")) &&
    path.split("/").every(validPart) &&
    supported.test(path) &&
    !path.toLowerCase().endsWith(".project.json")
  );
}

export async function collect(folder: string) {
  const files = new Map<string, string>();
  await Promise.all(
    roots.map(async (name) => {
      const base = join(folder, name);
      const entries = await readdir(base, { recursive: true, withFileTypes: true });
      await Promise.all(
        entries.map(async (entry) => {
          const file = join(entry.parentPath, entry.name);
          const path = relative(folder, file).split(sep).join("/");
          if (
            !entry.isFile() ||
            !supported.test(path) ||
            path.toLowerCase().endsWith(".project.json")
          )
            return;
          if (!validPath(path)) throw new WslError({ message: "Unsupported Studio file: " + path });
          files.set(path, (await readFile(file)).toString("base64"));
        }),
      );
    }),
  );
  if (new Set([...files.keys()].map((file) => file.toLowerCase())).size !== files.size)
    throw new WslError({ message: "Studio cannot mirror files that differ only by case." });
  return files;
}

export function delta(before: Map<string, string>, after: Map<string, string>) {
  const files: Array<[string, string | null]> = [];
  for (const [key, value] of after) if (before.get(key) !== value) files.push([key, value]);
  for (const key of before.keys()) if (!after.has(key)) files.push([key, null]);
  return files;
}

const changes = Schema.Array(Schema.Tuple([Schema.String, Schema.NullOr(Schema.String)]));
export async function applyFiles(folder: string, input: unknown) {
  const batch = Schema.decodeUnknownSync(changes)(input);
  if (!batch.every(([file]) => validPath(file)))
    throw new WslError({ message: "Invalid Studio mirror path." });
  await Promise.all(
    batch
      .filter(([, value]) => value === null)
      .map(([file]) => rm(join(folder, file), { force: true })),
  );
  await Promise.all(
    batch.map(async ([file, value]) => {
      if (value === null) return;
      const path = join(folder, file);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, Buffer.from(value, "base64"));
    }),
  );
}

export function mirrorProject(input: unknown) {
  if (typeof input !== "string") throw new WslError({ message: "Missing Rojo project." });
  return JSON.stringify(
    JSON.parse(input, (key: string, value: unknown) => {
      if (key !== "$path") return value;
      if (
        typeof value !== "string" ||
        !roots.some((root) => value === root || value.startsWith(root + "/")) ||
        !value.split("/").every(validPart)
      )
        throw new WslError({
          message: "WSL supports Rojo paths under the starter's output, map and runtime folders.",
        });
      return "mirror/" + value;
    }),
  );
}
