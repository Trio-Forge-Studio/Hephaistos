import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { storyTools } from "@hephaistos/contracts";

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

const cwd = join(homedir(), storyTools);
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
