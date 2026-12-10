/**
 * Trial E3, the same compiled Nest Raid specs in ree and hidden Studio.
 *
 *   node e3.ts   Compiles once, then runs ree five times and Studio three times.
 *
 * Close Studio and stop rbx-forge before running the trial. Each time runs from
 * starting the runner command to parsing its JSON report. The compile is outside
 * that interval. E3 treats a median of five seconds or less as "a few seconds".
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { forge } from "./lib/forge.ts";
import { processes, studioProcesses, until } from "./lib/processes.ts";

const TRIALS = dirname(fileURLToPath(import.meta.url));
const GAME = join(TRIALS, "../game");
const RESULTS = join(TRIALS, "results");
const EXPECTED_TESTS = (readFileSync(join(GAME, "src", "shared", "rules.spec.ts"), "utf8").match(/^\s*it\(/gm) ?? []).length;
const FAST_MS = 5_000;
const JEST_CLI = "node_modules/@isentinel/jest-roblox/bin/jest-roblox.js";
const JEST_PLUGIN = /^JestRobloxRunner\.cli-g\d+-0\.4\.12-[a-f\d]+\.rbxm$/i;
const PROTECTED_PLUGINS = ["ForgePlugin.rbxm", "MCPPlugin.rbxmx", "RojoManagedPlugin.rbxm"];

type JsonObject = Record<string, unknown>;
type Runner = "ree" | "studio-cli";
type Command = readonly [program: string, ...args: string[]];

interface Run {
	exitCode: number | null;
	ms: number;
	report?: JsonObject;
	issue?: string;
	stdout?: string;
	stderr?: string;
}

interface Series {
	runner: Runner;
	command: Command;
	requested: number;
	runs: Run[];
	skip?: string;
	updateRecovery?: string[];
}

interface PluginCleanup {
	added: string[];
	removed: string[];
	protectedUnchanged: Record<string, boolean>;
}

function object(value: unknown): JsonObject {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new Error("Expected a JSON object");
	}
	return value as JsonObject;
}

function readReport(runner: Runner, stdout: string): JsonObject {
	const response = object(JSON.parse(stdout));
	if (runner === "studio-cli") return response;

	if (response.status !== "ok" || response.errors !== 0 || !Array.isArray(response.output)) {
		throw new Error(`ree did not finish cleanly: ${response.failure ?? response.status}`);
	}
	for (const entry of response.output) {
		const { message } = object(entry);
		if (typeof message === "string" && message.startsWith("@jest ")) {
			return object(JSON.parse(message.slice(6)));
		}
	}
	throw new Error("ree returned no @jest report");
}

function passingNames(report: JsonObject): string[] {
	const { numPassedTests, numTotalTests, numFailedTests, success, testResults } = report;
	if (success !== true || numPassedTests !== EXPECTED_TESTS || numTotalTests !== EXPECTED_TESTS || numFailedTests !== 0) {
		throw new Error(`Expected ${EXPECTED_TESTS} passes and no failures. Got ${numPassedTests} passed, ${numFailedTests} failed, ${numTotalTests} total (success=${success})`);
	}
	if (!Array.isArray(testResults) || testResults.length !== 1) throw new Error("Expected one rules suite");
	const suite = object(testResults[0]);
	if (typeof suite.testFilePath !== "string" || !/(^|[\\/])rules\.spec(?:\.(?:ts|luau))?$/.test(suite.testFilePath)
		|| !Array.isArray(suite.testResults)) {
		throw new Error("Expected a report from rules.spec");
	}
	const names = suite.testResults.map((raw: unknown) => {
		const test = object(raw);
		if (test.status !== "passed" || typeof test.fullName !== "string" || !test.fullName.startsWith("Nest Raid rules ")) {
			throw new Error("Expected a named passing test in rules.spec");
		}
		return test.fullName;
	});
	if (names.length !== EXPECTED_TESTS || new Set(names).size !== EXPECTED_TESTS) {
		throw new Error(`Expected ${EXPECTED_TESTS} distinct test names`);
	}
	return names.sort();
}

function runOne(series: Series, previousNames: string[] | undefined, env: NodeJS.ProcessEnv): Run {
	const [program, ...args] = series.command;
	const started = performance.now();
	const child = spawnSync(program, args, { cwd: GAME, env, encoding: "utf8", windowsHide: true });
	const run: Run = { exitCode: child.status, ms: 0 };
	try {
		if (child.error) throw child.error;
		if (child.signal) throw new Error(`Runner terminated by ${child.signal}`);
		run.report = readReport(series.runner, child.stdout);
		run.ms = performance.now() - started;
		const names = passingNames(run.report);
		if (child.status !== 0) throw new Error(`Runner exited with code ${child.status}`);
		if (previousNames && names.some((name, index) => name !== previousNames[index])) {
			throw new Error("This report lists different tests from the first passing report");
		}
	} catch (error) {
		if (!run.report) run.ms = performance.now() - started;
		run.issue = error instanceof Error ? error.message : String(error);
		if (!run.report && child.stdout) run.stdout = child.stdout.trim();
	}
	if (child.stderr?.trim()) run.stderr = child.stderr.trim();
	return run;
}

const installerRuns = () => processes("RobloxStudioInstaller.exe").length > 0;

async function preflight(): Promise<string | undefined> {
	if (studioProcesses().length > 0) return "Roblox Studio is open";
	if (installerRuns()) return "Roblox Studio installer is running";
	const status = await forge(GAME, ["status"]);
	if (status.ok) return "An rbx-forge session is active for this game";
	if (status.error?.code !== "not_running") return `Could not verify rbx-forge status: ${JSON.stringify(status.error)}`;
	return undefined;
}

async function recoverStudioUpdate(): Promise<string> {
	await until(() => installerRuns() ? undefined : true, 600_000, 1_000);
	if (installerRuns()) return "Roblox Studio installer did not finish";
	await until(() => studioProcesses().length > 0 ? true : undefined, 30_000, 500);
	if (studioProcesses().length === 0) return "Installer finished without leaving Studio open";
	const stop = await forge(GAME, ["stop"], 30_000);
	await until(() => studioProcesses().length === 0 ? true : undefined, 10_000, 500);
	return stop.ok ? "Installer finished and forge stop ran" : `forge stop failed: ${JSON.stringify(stop.error)}`;
}

function describeRun(run: Run): string {
	if (!run.issue) return seconds(run.ms);
	const suites = run.report?.testResults;
	const suite = Array.isArray(suites) && suites.length > 0 ? object(suites[0]) : undefined;
	const diagnostic = suite?.failureMessage ?? run.stderr ?? run.stdout;
	return `exit ${run.exitCode}, ${run.issue}${diagnostic ? `\n${diagnostic}` : ""}`;
}

async function measure(series: Series, firstNames?: string[], env = process.env): Promise<string[] | undefined> {
	let names = firstNames;
	let retriedUpdate = false;
	while (series.runs.length < series.requested) {
		series.skip = await preflight();
		if (series.skip) break;

		const run = runOne(series, names, env);
		console.log(`${series.runner} run ${series.runs.length + 1}/${series.requested}  ${describeRun(run)}`);
		if (!run.report && series.runner === "studio-cli" && !retriedUpdate && installerRuns()) {
			retriedUpdate = true;
			const recovery = await recoverStudioUpdate();
			series.updateRecovery = [describeRun(run), recovery];
			console.log(recovery);
			continue;
		}

		series.runs.push(run);
		if (!run.issue && run.report) names ??= passingNames(run.report);
		if (!run.report || run.report.numTotalTests === 0) {
			series.skip = "Runner could not execute the suite";
			break;
		}
	}
	if (series.skip) console.log(`${series.runner} skipped remaining runs. ${series.skip}`);
	return names;
}

function pluginNames(directory: string): string[] {
	return existsSync(directory) ? readdirSync(directory, { withFileTypes: true })
		.filter((entry) => entry.isFile()).map((entry) => entry.name) : [];
}

function fingerprint(directory: string, name: string): string | undefined {
	const path = join(directory, name);
	return existsSync(path) ? createHash("sha256").update(readFileSync(path)).digest("hex") : undefined;
}

async function measureStudio(series: Series, expected: string[] | undefined): Promise<PluginCleanup | undefined> {
	const localAppData = process.env.LOCALAPPDATA;
	if (!localAppData || !existsSync(join(GAME, JEST_CLI))) {
		series.skip = localAppData ? "Jest CLI is missing. Run bun install in game" : "LOCALAPPDATA is missing";
		return;
	}

	const directory = join(localAppData, "Roblox", "Plugins");
	const before = new Set(pluginNames(directory));
	if ([...before].some((name) => /^JestRobloxRunner\.cli-g\d+-/i.test(name))) {
		series.skip = "An existing managed Jest plugin could be swept by the CLI";
		return;
	}
	const protectedHashes = PROTECTED_PLUGINS.map((name) => fingerprint(directory, name));
	const cleanup: PluginCleanup = { added: [], removed: [], protectedUnchanged: {} };
	try {
		await measure(series, expected, { ...process.env, JEST_ROBLOX_PLUGINS_DIR: directory });
	} finally {
		cleanup.added = pluginNames(directory).filter((name) => !before.has(name) && JEST_PLUGIN.test(name));
		for (const name of cleanup.added) {
			unlinkSync(join(directory, name));
			if (!existsSync(join(directory, name))) cleanup.removed.push(name);
		}
		for (const [index, name] of PROTECTED_PLUGINS.entries()) {
			cleanup.protectedUnchanged[name] = fingerprint(directory, name) === protectedHashes[index];
		}
	}
	return cleanup;
}

function summarize(series: Series) {
	const times = series.runs.filter((run) => !run.issue).map((run) => run.ms);
	const sorted = [...times].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	const median = sorted.length === 0 ? undefined : sorted.length % 2 === 0
		? (sorted[middle - 1] + sorted[middle]) / 2
		: sorted[middle];
	return {
		runner: series.runner,
		passed: times.length,
		requested: series.requested,
		median,
		min: sorted.at(0),
		max: sorted.at(-1),
		first: series.runs[0]?.issue ? undefined : series.runs[0]?.ms,
		skip: series.skip,
	};
}

const seconds = (ms: number | undefined) => ms === undefined ? "—" : `${(ms / 1000).toFixed(2)} s`;

async function main(): Promise<void> {
	const ree: Series = {
		runner: "ree", requested: 5, runs: [],
		command: ["ree", "run", "--harness", "test/run-jest.luau", "--rojo", "test.project.json",
			"--mode", "edit", "--run-context", "edit", "--load-module", "--seconds", "60"],
	};
	const studio: Series = {
		runner: "studio-cli", requested: 3, runs: [],
		command: [process.execPath, JEST_CLI, "--backend", "studio-cli", "--formatters", "json", "--no-color"],
	};
	const timings = "Runner command to parsed JSON over stdout. The single roblox-ts compile is outside the timings.";
	console.log(`E3 Jest trial. ${timings}`);

	const blocked = await preflight();
	const compile = blocked ? undefined : await forge(GAME, ["compile"]);
	const reeVersion = compile?.ok
		? spawnSync("ree", ["--version"], { cwd: GAME, encoding: "utf8", windowsHide: true }) : undefined;
	let cleanup: PluginCleanup | undefined;
	if (blocked || !compile?.ok) {
		ree.skip = studio.skip = blocked ?? `Compile failed: ${JSON.stringify(compile)}`;
	} else {
		let names: string[] | undefined;
		if (reeVersion?.status === 0) names = await measure(ree);
		else ree.skip = reeVersion?.error?.message || reeVersion?.stderr?.trim() || "Could not run ree --version";
		cleanup = await measureStudio(studio, names);
	}

	const summary = [ree, studio].map(summarize);
	for (const row of summary) if (row.skip) console.log(`${row.runner}. ${row.skip}`);
	console.table(summary.map((row) => ({
		Runner: row.runner,
		Passed: `${row.passed}/${row.requested}`,
		Median: seconds(row.median),
		Range: row.min === undefined ? "—" : `${seconds(row.min)} to ${seconds(row.max)}`,
		First: seconds(row.first),
	})));
	const pass = summary.some(({ median, passed, requested }) => passed === requested && median !== undefined && median <= FAST_MS);
	const final = { studio: studioProcesses(), forge: await forge(GAME, ["status"]) };
	const clean = final.studio.length === 0 && final.forge.error?.code === "not_running"
		&& (cleanup === undefined || (cleanup.added.length === cleanup.removed.length
			&& Object.values(cleanup.protectedUnchanged).every(Boolean)));
	console.log(`E3 ${pass ? "PASS" : "FAIL"}. A runner needs every run to pass and a median of ${seconds(FAST_MS)} or less.`);
	if (cleanup) console.log("Studio plugin cleanup", cleanup);
	if (!clean) console.error("Studio or rbx-forge is active, or plugin cleanup failed. See the saved result.");

	mkdirSync(RESULTS, { recursive: true });
	const at = new Date().toISOString();
	const file = join(RESULTS, `E3-jest-${at.replace(/[:.]/g, "-")}.json`);
	const machine = { cpu: cpus()[0]?.model.trim(), cores: cpus().length, memoryGb: Math.round(totalmem() / 2 ** 30) };
	writeFileSync(file, JSON.stringify({
		trial: "E3", at, pass, clean, expectedTests: EXPECTED_TESTS, fastMs: FAST_MS, timings, machine,
		versions: { node: process.version, ree: reeVersion?.stdout?.trim(), jestRoblox: "0.4.12" },
		compile, summary, ree, studio, cleanup, final,
	}, null, "\t"));
	console.log(`Result: ${relative(TRIALS, file)}`);
	process.exitCode = pass && clean ? 0 : 1;
}

await main();
