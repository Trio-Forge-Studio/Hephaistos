/**
 * Trial E2, the build measurements.
 *
 * It measures what standard roblox-ts costs on this machine for the game:
 * a full build, a build with nothing changed, and a rebuild in watch mode after one edit.
 *
 *   node e2.ts                  Measures Nest Raid in ../games/nest-raid, five runs of each kind.
 *   node e2.ts --runs 3         Does three runs of each kind.
 *   node e2.ts --copies 10      Measures a larger game. It first copies the source of the game ten times
 *                               into src/shared/bulk, and removes the copies at the end. Nothing runs the copies.
 *   node e2.ts --game <dir>     Measures another copy of the game.
 *   node e2.ts --profile        Profiles one full build and prints where its time goes.
 *                               A profiled build is slower, so its time is not a result.
 *
 *   node e2.ts --busy           Runs while Roblox Studio is open. Studio takes CPU time from the compiler,
 *                               so the result is marked as not clean.
 *
 * Close Roblox Studio and stop the rbx-forge session of the game first. The script refuses to run otherwise.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { cpus, tmpdir, totalmem } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { forge, type ForgeStatus } from "./lib/forge.ts";
import { studioProcesses } from "./lib/processes.ts";
import { GAME as NEST_RAID } from "./lib/game.ts";

const TRIALS = dirname(fileURLToPath(import.meta.url));
const RESULTS = join(TRIALS, "results");
const PRELOAD = join(TRIALS, "lib", "usage-preload.cjs");

const args = process.argv.slice(2);
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const GAME = resolve(option("--game") ?? NEST_RAID);
const RUNS = Number(option("--runs") ?? 5);
const COPIES = Number(option("--copies") ?? 0);
const SRC = join(GAME, "src");
const OUT = join(GAME, "out");
const BULK = join(SRC, "shared", "bulk");
const COMPILER = join(GAME, "node_modules", "roblox-ts", "out", "CLI", "cli.js");

// Numbers

interface Spread {
	median: number;
	min: number;
	max: number;
	runs: number[];
}

function spread(runs: number[]): Spread {
	const sorted = [...runs].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	const median = sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
	return { median, min: sorted[0], max: sorted[sorted.length - 1], runs };
}

const seconds = (ms: number) => (ms / 1000).toFixed(2);
const show = (value: Spread, unit: (n: number) => string) => `${unit(value.median)} (${unit(value.min)} to ${unit(value.max)})`;

// The game

function sourceFiles(dir = SRC): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return sourceFiles(path);
		return /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [path] : [];
	});
}

function outputFiles(dir = OUT): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return outputFiles(path);
		return entry.name.endsWith(".luau") ? [path] : [];
	});
}

/** The Luau file that roblox-ts writes for one source file. */
const outputOf = (source: string) => join(OUT, relative(SRC, source)).replace(/\.tsx?$/, ".luau");

/** How many other source files import each source file. */
function importCounts(files: string[]): Map<string, number> {
	const counts = new Map(files.map((file) => [file, 0]));
	const candidates = (base: string) => [`${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")];

	for (const file of files) {
		const imported = new Set<string>();
		for (const match of readFileSync(file, "utf8").matchAll(/from\s+["']([^"']+)["']/g)) {
			const bases = match[1].startsWith(".") ? [resolve(dirname(file), match[1])] : [join(SRC, match[1])];
			const target = bases.flatMap(candidates).find((path) => counts.has(path));
			if (target && target !== file) imported.add(target);
		}
		for (const target of imported) counts.set(target, (counts.get(target) ?? 0) + 1);
	}
	return counts;
}

/** The file that the most files import, and a file that none imports. An edit of the first one reaches the most code. */
function editTargets(files: string[]): { hub: string; leaf: string } {
	const counts = [...importCounts(files).entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
	const hub = option("--hub") ? resolve(GAME, option("--hub") as string) : counts[0][0];
	const leaves = counts.filter(([file, count]) => count === 0 && file !== hub).map(([file]) => file);
	const leaf = option("--leaf") ? resolve(GAME, option("--leaf") as string) : (leaves[0] ?? counts[counts.length - 1][0]);
	return { hub, leaf };
}

// The machine

function cpuLoadPercent(): number {
	const text = execFileSync(
		"powershell.exe",
		["-NoProfile", "-Command", "(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average"],
		{ encoding: "utf8" },
	);
	return Number(text.trim());
}

function peakWorkingSetMb(pid: number): number {
	const text = execFileSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Process -Id ${pid}).PeakWorkingSet64`], { encoding: "utf8" });
	return Math.round(Number(text.trim()) / 1024 / 1024);
}

// One build

interface Build {
	wallMs: number;
	/** CPU time of the compiler process, user and system. */
	cpuMs: number;
	peakMemoryMb: number;
	luauFiles: number;
}

/** Removes what a build writes, so the next build starts as it does in a fresh clone. */
function cleanOutput(): void {
	rmSync(OUT, { recursive: true, force: true });
	rmSync(join(GAME, "include"), { recursive: true, force: true });
	rmSync(join(GAME, "flamework.build"), { force: true });
}

/**
 * Copies the source of the game into src/shared/bulk, once per copy. The copies compile and never run.
 * They sit under src/shared because roblox-ts refuses a file that the Rojo project does not map.
 */
function addCopies(count: number): void {
	rmSync(BULK, { recursive: true, force: true });
	const originals = sourceFiles();
	for (let index = 1; index <= count; index++) {
		for (const file of originals) {
			const target = join(BULK, `c${index}`, relative(SRC, file));
			mkdirSync(dirname(target), { recursive: true });
			cpSync(file, target);
		}
	}
}

function build(extraNodeArgs: string[] = []): Build {
	const usageFile = join(mkdtempSync(join(tmpdir(), "e2-")), "usage.json");
	const started = performance.now();
	try {
		execFileSync(process.execPath, ["--require", PRELOAD, ...extraNodeArgs, COMPILER], {
			cwd: GAME,
			env: { ...process.env, E2_USAGE_FILE: usageFile },
			stdio: ["ignore", "pipe", "pipe"],
		});
	} catch (error) {
		const output = String((error as { stdout?: Buffer }).stdout ?? "").replace(/\x1b\[[0-9;]*m/g, "");
		throw new Error(`The build failed:\n${output.slice(0, 3_000)}`);
	}
	const wallMs = performance.now() - started;

	const usage = JSON.parse(readFileSync(usageFile, "utf8")) as { userCPUTime: number; systemCPUTime: number; maxRSS: number };
	const luauFiles = outputFiles().length;
	if (luauFiles === 0) throw new Error("The build wrote no Luau file");
	return {
		wallMs,
		cpuMs: (usage.userCPUTime + usage.systemCPUTime) / 1000,
		peakMemoryMb: Math.round(usage.maxRSS / 1024),
		luauFiles,
	};
}

// Watch mode

interface Watch {
	child: ChildProcess;
	/** Resolves with the number of errors of the next finished compile. */
	nextCompile(timeoutMs: number): Promise<number>;
}

function startWatch(): Watch {
	const child = spawn(process.execPath, [COMPILER, "-w"], { cwd: GAME, stdio: ["ignore", "pipe", "pipe"] });
	let waiting: ((errors: number) => void) | undefined;
	let buffered: number[] = [];

	const read = (chunk: Buffer) => {
		for (const match of chunk.toString().matchAll(/Found (\d+) errors?\. Watching for file changes/g)) {
			const errors = Number(match[1]);
			if (waiting) {
				const resolveWaiting = waiting;
				waiting = undefined;
				resolveWaiting(errors);
			} else {
				buffered.push(errors);
			}
		}
	};
	child.stdout?.on("data", read);
	child.stderr?.on("data", read);

	return {
		child,
		nextCompile(timeoutMs) {
			return new Promise((resolveCompile, reject) => {
				const early = buffered.shift();
				if (early !== undefined) return resolveCompile(early);
				const timer = setTimeout(() => reject(new Error(`The watch-mode compiler finished no compile in ${timeoutMs} ms`)), timeoutMs);
				waiting = (errors) => {
					clearTimeout(timer);
					resolveCompile(errors);
				};
				buffered = [];
			});
		},
	};
}

/** Appends one export to a file. The edit changes what the file exports, so every file that imports it is checked again. */
function edit(file: string, original: string, token: string): void {
	writeFileSync(file, `${original}\nexport const ${token} = ${Date.now()};\n`);
}

async function waitForToken(file: string, token: string, timeoutMs: number): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (existsSync(file) && readFileSync(file, "utf8").includes(token)) return;
		await new Promise((done) => setTimeout(done, 20));
	}
	throw new Error(`${file} does not hold ${token} after ${timeoutMs} ms, so the rebuild did not happen`);
}

interface WatchResult {
	firstCompileMs: number;
	leafMs: number[];
	hubMs: number[];
	peakMemoryMb: number;
}

async function measureWatch(targets: { hub: string; leaf: string }): Promise<WatchResult> {
	const originals = { hub: readFileSync(targets.hub, "utf8"), leaf: readFileSync(targets.leaf, "utf8") };
	cleanOutput();

	const started = performance.now();
	const watch = startWatch();
	const result: WatchResult = { firstCompileMs: 0, leafMs: [], hubMs: [], peakMemoryMb: 0 };

	try {
		const firstErrors = await watch.nextCompile(600_000);
		result.firstCompileMs = performance.now() - started;
		if (firstErrors !== 0) throw new Error(`The first compile in watch mode has ${firstErrors} error(s)`);

		for (let index = 0; index < RUNS; index++) {
			for (const kind of ["leaf", "hub"] as const) {
				const token = `E2_BENCH_${kind.toUpperCase()}_${index}`;
				const editStarted = performance.now();
				edit(targets[kind], originals[kind], token);
				const errors = await watch.nextCompile(600_000);
				const ms = performance.now() - editStarted;
				if (errors !== 0) throw new Error(`The rebuild after the ${kind} edit has ${errors} error(s)`);
				await waitForToken(outputOf(targets[kind]), token, 5_000);
				result[`${kind}Ms`].push(ms);
			}
		}

		if (watch.child.pid) result.peakMemoryMb = peakWorkingSetMb(watch.child.pid);
	} finally {
		watch.child.kill();
		writeFileSync(targets.hub, originals.hub);
		writeFileSync(targets.leaf, originals.leaf);
	}
	return result;
}

// The path an agent waits on: an edit, then `forge status --wait`

async function measureForge(targets: { hub: string }): Promise<{ upMs: number; editToFreshBuildMs: number[] }> {
	const original = readFileSync(targets.hub, "utf8");
	cleanOutput();

	const up = await forge(GAME, ["up"]);
	if (!up.ok) throw new Error(`forge up failed: ${JSON.stringify(up.error)}`);
	const editToFreshBuildMs: number[] = [];

	try {
		for (let index = 0; index < RUNS; index++) {
			const token = `E2_BENCH_FORGE_${index}`;
			const started = performance.now();
			edit(targets.hub, original, token);
			const status = await forge(GAME, ["status", "--wait"]);
			const ms = performance.now() - started;
			const errors = (status.data as ForgeStatus | null)?.services.compiler.lastBuild?.errors;
			if (!status.ok || errors !== 0) throw new Error(`The build after the edit failed: ${JSON.stringify(status.error ?? errors)}`);
			await waitForToken(outputOf(targets.hub), token, 5_000);
			editToFreshBuildMs.push(ms);
		}
	} finally {
		writeFileSync(targets.hub, original);
		await forge(GAME, ["status", "--wait"]);
		await forge(GAME, ["down"]);
	}
	return { upMs: up.ms, editToFreshBuildMs };
}

// Profile

interface CpuProfile {
	nodes: { id: number; callFrame: { functionName: string; url: string } }[];
	samples: number[];
	timeDeltas: number[];
}

function bucketOf(frame: { functionName: string; url: string }): string {
	const url = frame.url.replace(/\\/g, "/");
	if (frame.functionName === "(garbage collector)") return "garbage collector";
	if (frame.functionName === "(idle)") return "idle";
	if (url.includes("/node_modules/typescript/")) return "typescript";
	if (url.includes("rbxts-transformer-flamework")) return "flamework transformer";
	if (url.includes("/node_modules/roblox-ts/") || url.includes("/node_modules/@roblox-ts/")) return "roblox-ts";
	if (url.includes("/node_modules/")) return `other package: ${/node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(url)?.[1]}`;
	if (url.startsWith("node:") || url === "") return "node";
	return "other";
}

function profile(): void {
	const dir = mkdtempSync(join(tmpdir(), "e2-profile-"));
	cleanOutput();
	const result = build(["--cpu-prof", "--cpu-prof-dir", dir]);
	const file = readdirSync(dir).find((name) => name.endsWith(".cpuprofile"));
	if (!file) throw new Error("The profiled build wrote no profile");

	const data = JSON.parse(readFileSync(join(dir, file), "utf8")) as CpuProfile;
	const bucketById = new Map(data.nodes.map((node) => [node.id, bucketOf(node.callFrame)]));
	const totals = new Map<string, number>();
	data.samples.forEach((id, index) => {
		const bucket = bucketById.get(id) ?? "other";
		totals.set(bucket, (totals.get(bucket) ?? 0) + (data.timeDeltas[index] ?? 0));
	});

	const all = [...totals.values()].reduce((sum, value) => sum + value, 0);
	console.log(`Profiled full build: ${seconds(result.wallMs)} s wall. Share of the sampled time by the code that ran:`);
	const share = (micros: number) => `${((micros / all) * 100).toFixed(1).padStart(5)} %`;
	const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1]);
	const large = sorted.filter(([, micros]) => micros / all >= 0.01);
	for (const [bucket, micros] of large) console.log(`  ${share(micros)}  ${bucket}`);
	const rest = sorted.slice(large.length).reduce((sum, [, micros]) => sum + micros, 0);
	if (rest > 0) console.log(`  ${share(rest)}  the rest, each under 1 %`);
}

// Main

function packageVersion(name: string): string {
	const file = join(GAME, "node_modules", ...name.split("/"), "package.json");
	return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { version: string }).version : "not installed";
}

async function main(): Promise<void> {
	const studioOpen = studioProcesses().length > 0;
	if (studioOpen && !args.includes("--busy")) throw new Error("Close Roblox Studio first. It takes CPU time from the compiler.");
	if ((await forge(GAME, ["status"])).ok) throw new Error("An rbx-forge session runs for this game. Run `bun x forge down` first.");

	if (existsSync(BULK)) throw new Error(`${BULK} exists. A run that stopped early left it. Delete it first.`);
	if (COPIES > 0) addCopies(COPIES);
	try {
		if (args.includes("--profile")) profile();
		else await measure(studioOpen);
	} finally {
		rmSync(BULK, { recursive: true, force: true });
		if (COPIES > 0) cleanOutput();
	}
}

async function measure(studioOpen: boolean): Promise<void> {
	const files = sourceFiles();
	const targets = editTargets(files);
	const lines = files.reduce((sum, file) => sum + readFileSync(file, "utf8").split("\n").length, 0);
	const bytes = files.reduce((sum, file) => sum + statSync(file).size, 0);
	const machine = {
		cpu: cpus()[0].model.trim(),
		cores: cpus().length,
		memoryGb: Math.round(totalmem() / 2 ** 30),
		cpuLoadBefore: cpuLoadPercent(),
		studioOpen,
	};
	const versions = Object.fromEntries(
		["roblox-ts", "typescript", "rbxts-transformer-flamework", "@flamework/core", "rbx-forge"].map((name) => [name, packageVersion(name)]),
	);
	const game = { files: files.length, lines, kilobytes: Math.round(bytes / 1024), copies: COPIES };

	console.log("E2 build measurements", { game, machine, versions, node: process.version, runs: RUNS });
	console.log(`Edits go to ${relative(GAME, targets.leaf)} (no file imports it) and ${relative(GAME, targets.hub)} (the most files import it).`);

	const full: Build[] = [];
	const unchanged: Build[] = [];
	for (let index = 0; index < RUNS; index++) {
		cleanOutput();
		full.push(build());
		unchanged.push(build());
	}

	const watch = await measureWatch(targets);
	const viaForge = await measureForge(targets);
	const cpuLoadAfter = cpuLoadPercent();

	const summary = {
		fullBuildS: spread(full.map((run) => run.wallMs / 1000)),
		fullBuildCpuS: spread(full.map((run) => run.cpuMs / 1000)),
		fullBuildPeakMemoryMb: spread(full.map((run) => run.peakMemoryMb)),
		unchangedBuildS: spread(unchanged.map((run) => run.wallMs / 1000)),
		unchangedBuildPeakMemoryMb: spread(unchanged.map((run) => run.peakMemoryMb)),
		watchFirstCompileS: watch.firstCompileMs / 1000,
		watchRebuildLeafS: spread(watch.leafMs.map((ms) => ms / 1000)),
		watchRebuildHubS: spread(watch.hubMs.map((ms) => ms / 1000)),
		watchPeakMemoryMb: watch.peakMemoryMb,
		forgeUpS: viaForge.upMs / 1000,
		forgeEditToFreshBuildS: spread(viaForge.editToFreshBuildMs.map((ms) => ms / 1000)),
		luauFiles: full[0].luauFiles,
	};

	const s = (n: number) => `${n.toFixed(2)} s`;
	const mb = (n: number) => `${Math.round(n)} MB`;
	console.log(`
Median of ${RUNS} runs, with the range.
  Full build                      ${show(summary.fullBuildS, s)}, CPU ${show(summary.fullBuildCpuS, s)}, peak memory ${show(summary.fullBuildPeakMemoryMb, mb)}
  Build with nothing changed      ${show(summary.unchangedBuildS, s)}, peak memory ${show(summary.unchangedBuildPeakMemoryMb, mb)}
  Watch mode, first compile       ${s(summary.watchFirstCompileS)}
  Watch mode, edit of a leaf      ${show(summary.watchRebuildLeafS, s)}
  Watch mode, edit of the hub     ${show(summary.watchRebuildHubS, s)}
  Watch mode, peak memory         ${mb(summary.watchPeakMemoryMb)}
  forge up, compiler only         ${s(summary.forgeUpS)}
  Edit, then forge status --wait  ${show(summary.forgeEditToFreshBuildS, s)}
  Luau files written              ${summary.luauFiles}
  CPU load before and after       ${machine.cpuLoadBefore} % and ${cpuLoadAfter} %`);

	mkdirSync(RESULTS, { recursive: true });
	const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
	const file = join(RESULTS, `E2-build-${stamp}.json`);
	writeFileSync(
		file,
		JSON.stringify(
			{ trial: "E2", at: new Date().toISOString(), game, machine: { ...machine, cpuLoadAfter }, versions, node: process.version, targets, summary, full, unchanged, watch, viaForge },
			null,
			"\t",
		),
	);
	console.log(`Result: ${file}`);
}

await main();
