import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, cpSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { desktopDirectory } from "./electron.ts";
import { pathToFileURL } from "node:url";

const native = join(
  homedir(),
  ".rokit/tool-storage/anime-vanguards/roblox-ui-renderer/0.20.0/roblox-ui-renderer.exe",
);
if (
  createHash("sha256").update(readFileSync(native)).digest("hex") !==
  "d0355ce936365c146e717575082816ed830e2233e4a58bc546184c7e11de5eb7"
)
  throw new Error("Expected RUR 0.20.0 for Windows x64 from Rokit.");

const sdk = process.env["EMSDK"];
if (
  !sdk ||
  !existsSync(join(sdk, "upstream/emscripten/emscripten-version.txt")) ||
  readFileSync(join(sdk, "upstream/emscripten/emscripten-version.txt"), "utf8").trim() !==
    '"6.0.10"'
)
  throw new Error("Activate Emscripten 6.0.10 and set EMSDK to the SDK directory.");
if (!execFileSync("rustc", ["--version"], { encoding: "utf8" }).startsWith("rustc 1.99.1 "))
  throw new Error("Use Rust 1.99.1 with the wasm32-unknown-emscripten target.");

const cwd = join(homedir(), ".hephaistos-tools/rur-0.20.0");
const repository = "https://github.com/Anime-Vanguards/roblox-ui-renderer.git";
const commit = "bdcf83a97bb26c990bc3878bf306186e52a1b7b7";
if (!existsSync(cwd)) {
  execFileSync("git", ["clone", "--depth", "1", "--branch", "v0.20.0", repository, cwd], {
    stdio: "inherit",
  });
}
const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
if (git("rev-parse", "HEAD").trim() !== commit)
  throw new Error("Unexpected RUR checkout in " + cwd);

function adapt(file: string, replacements: readonly [string, string][]) {
  let source = file.endsWith("rur-web.js")
    ? readFileSync(join(cwd, file), "utf8")
    : git("show", commit + ":" + file);
  if (file === "tools/web/bundle.mjs") {
    const start = source.indexOf("const { findNativeApp }");
    const end = source.indexOf("const studio = studioContentRoots()", start);
    if (start < 0 || end < 0) throw new Error("Missing RUR build discovery");
    source =
      source.slice(0, start) +
      "const state = stateDir();\n  project = path.resolve(project);\n  " +
      source.slice(end);
  }
  for (const [before, after] of replacements) {
    if (!source.includes(before)) throw new Error("RUR source changed in " + file);
    source = source.replace(before, after);
  }
  writeFileSync(join(cwd, file), source);
}

adapt("native/src/web.rs", [
  [
    "    if margin > 0 {",
    '    argv.extend(["--rojo".into(), "/project/default.project.json".into()]);\n    if margin > 0 {',
  ],
  [
    '"engineDiagnostics": ready.get("diagnostics"),',
    '"controls": ready.get("controls"), "engineDiagnostics": ready.get("diagnostics"),',
  ],
]);
adapt("tools/web/bundle.mjs", [
  [
    'const wasm = fs.readFileSync(path.join(web, "rur_web.wasm"));',
    'const wasm = fs.readFileSync(path.join(web, "rur-web.gz.wasm"));',
  ],
  [
    "fs.writeFileSync(path.join(out, module), gzipWasm(wasm));",
    "fs.writeFileSync(path.join(out, module), wasm);",
  ],
  ['"--roots", roots.join(";")', '"--rojo", path.join(project, "default.project.json")'],
  ["roots: roots.map(virtual)", "roots: []"],
  ["const required = new Set();", "const required = new Set(files);"],
  [
    "const roots = placeRoots(project, storyPlace).filter(dir => fs.existsSync(dir));",
    'const roots = ["out","include","node_modules/@rbxts","node_modules/@flamework","map"].map(name=>path.join(project,name));',
  ],
  [
    "return required.has(path.resolve(full))",
    "return /\\.luau?$/.test(lower) || required.has(path.resolve(full))",
  ],
]);
execFileSync(process.execPath, ["tools/native-app/build.mjs", "--wasm"], {
  cwd,
  stdio: "inherit",
  env: { ...process.env, RUR_STATE_DIR: join(cwd, ".cache") },
});

adapt(".cache/native-app/web/rur-web.js", [
  [
    "eval(UTF8ToString(ptr))",
    'UTF8ToString(ptr) === "Intl.DateTimeFormat().resolvedOptions().timeZone" ? Intl.DateTimeFormat().resolvedOptions().timeZone : null',
  ],
]);

const stage = mkdtempSync(join(tmpdir(), "hephaistos-rur-"));
try {
  for (const file of [
    "LICENSE",
    "NOTICE",
    "THIRD_PARTY_NOTICES.md",
    "licenses/GPL-3.0.txt",
    "cli/entry.mjs",
    "cli/places.mjs",
    "cli/paths.mjs",
    "cli/assets.mjs",
    "tools/web/bundle.mjs",
    "native/web/host.js",
    "native/web/index.html",
    "data",
  ])
    cpSync(join(cwd, file), join(stage, file), { recursive: true });
  cpSync(native, join(stage, "rur-native.exe"));
  const web = join(cwd, ".cache/native-app/web");
  cpSync(join(web, "rur-web.js"), join(stage, "native/web/rur-web.js"));
  const { gzipWasm } = await import(pathToFileURL(join(cwd, "tools/web/bundle.mjs")).href);
  writeFileSync(
    join(stage, "native/web/rur-web.gz.wasm"),
    gzipWasm(readFileSync(join(web, "rur_web.wasm"))),
  );
  writeFileSync(
    join(stage, "SOURCE.txt"),
    repository +
      "\n" +
      commit +
      "\nModified for Hephaistos on 2026-12-13. See apps/desktop/scripts/prebuild-stories.ts for changes and build commands.\n",
  );
  execFileSync(
    "tar",
    ["-czf", join(desktopDirectory, "resources/rur-0.20.0.tar.gz"), "-C", stage, "."],
    { stdio: "inherit" },
  );
} finally {
  rmSync(stage, { recursive: true, force: true });
}
