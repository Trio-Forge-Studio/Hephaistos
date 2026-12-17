import { createHash } from "node:crypto";
import { createReadStream, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import * as Schema from "effect/Schema";
import { parseAllDocuments } from "yaml";

import { Archive, WindowsPackages } from "../../server/src/toolchain/Runtime.ts";
import { desktopDirectory, repositoryRoot, serverBundle } from "./electron.ts";

const manifest = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.String,
      version: Schema.String,
    }),
  ),
);

async function fingerprint(root: string, file: string) {
  const sha = createHash("sha256");
  await pipeline(createReadStream(file), sha);
  return {
    path: relative(root, file).split(sep).join("/"),
    size: statSync(file).size,
    sha256: sha.digest("hex"),
  };
}

export async function writeRuntimeManifests(app: string, sdk: string, transcribe: string) {
  const lock = parseAllDocuments(readFileSync(join(repositoryRoot, "pnpm-lock.yaml"), "utf8")).find(
    (doc) => doc.hasIn(["importers", "apps/server"]),
  );
  if (!lock || lock.errors.length) throw new Error("Missing or invalid server lockfile.");
  const npm = async (directory: string, entrypoint: string, vendor = "") => {
    const { name, version } = manifest(readFileSync(join(directory, "package.json"), "utf8"));
    const integrity = lock.getIn(["packages", name + "@" + version, "resolution", "integrity"]);
    if (typeof integrity !== "string" || !integrity.startsWith("sha512-"))
      throw new Error("Missing locked integrity for " + name + "@" + version);
    const root = join(directory, vendor);
    const files = await Promise.all(
      readdirSync(root, { withFileTypes: true, recursive: true })
        .filter((entry) => entry.isFile() && /\.(exe|dll)$/.test(entry.name))
        .map((entry) => fingerprint(root, join(entry.parentPath, entry.name))),
    );
    if (!files.some((file) => file.path === entrypoint))
      throw new Error("Missing " + entrypoint + " in " + name + "@" + version);
    return {
      url:
        "https://registry.npmjs.org/" +
        name +
        "/-/" +
        name.split("/").at(-1) +
        "-" +
        version +
        ".tgz",
      sha512: integrity.slice(7),
      root: vendor ? "package/" + vendor : "package",
      files,
    };
  };
  const codex = createRequire(serverBundle).resolve("@openai/codex/package.json");
  const windows = Schema.decodeUnknownSync(WindowsPackages)({
    claude: await npm(
      dirname(createRequire(sdk).resolve("@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe")),
      "claude.exe",
    ),
    codex: await npm(
      dirname(createRequire(codex).resolve("@openai/codex-win32-x64/package.json")),
      "bin/codex.exe",
      "vendor/x86_64-pc-windows-msvc",
    ),
    speech: await npm(
      dirname(
        createRequire(transcribe).resolve("@transcribe-cpp/win32-x64-cpu-vulkan/package.json"),
      ),
      "transcribe.dll",
    ),
  });
  writeFileSync(join(app, "apps/server/dist/windows.json"), JSON.stringify(windows));

  const folder = "dist-electron/rur";
  const source = join(desktopDirectory, folder);
  const archive = readFileSync(join(desktopDirectory, "resources/rur-0.20.0.tar.gz"));
  if (
    createHash("sha256").update(archive).digest("hex") !==
    "e98060b67b4bea7002d2180125e2093d730ba5ce0b61f78c407b155808b8fbef"
  )
    throw new Error("Update the pinned story archive URL and checksum before packaging.");
  const stories = Schema.decodeUnknownSync(Archive)({
    url: "https://raw.githubusercontent.com/Trio-Forge-Studio/rofoundry/6b21444969cdcad64f346263b5b06e31aa89edef/apps/desktop/resources/rur-0.20.0.tar.gz",
    sha512: createHash("sha512").update(archive).digest("base64"),
    root: ".",
    files: await Promise.all(
      ["rur-native.exe", "native/web/rur-web.gz.wasm", "native/web/rur-web.js"].map((file) =>
        fingerprint(source, join(source, file)),
      ),
    ),
  });
  writeFileSync(join(app, "apps/desktop", folder, "download.json"), JSON.stringify(stories));
}
