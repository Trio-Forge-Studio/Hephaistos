/**
 * Trial E5, a save and reload through each adapter in a fresh offline ree server.
 * Run from trials/ with `node e5.ts`. Compiling the game is outside the timings.
 * Each adapter runs three times, and each run is a new ree process with an empty store.
 * One more run checks that ProfileStore loads a profile while MessagingService:SubscribeAsync does not return.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { forge } from "./lib/forge.ts";

const GAME = fileURLToPath(new URL("../game/", import.meta.url));
const RESULTS = fileURLToPath(new URL("./results/", import.meta.url));
const RUNS = 3;
const ADAPTERS = [
	{ id: "profile-store", label: "ProfileStore@9580f7c" },
	{ id: "data-forge", label: "@rbxts/dataforge@0.4.1" },
];

function object(value: unknown): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new Error("Expected a JSON object");
	}
	return value as Record<string, unknown>;
}

function readReport(stdout: string): string {
	const run = object(JSON.parse(stdout));
	if (run.status !== "ok" || run.errors !== 0 || run.done !== true || run.runContext !== "server"
		|| !Array.isArray(run.output)) {
		throw new Error("ree did not finish the server harness cleanly");
	}
	const reports: string[] = [];
	for (const entry of run.output) {
		const { message } = object(entry);
		if (typeof message === "string" && message.startsWith("@e5 ")) reports.push(message.slice(4));
	}
	if (reports.length !== 1) throw new Error("Expected one @e5 report from ree");
	return reports[0];
}

function verifyReport(line: string): void {
	const { initial, reloaded, dataStoreRecord } = object(JSON.parse(line));
	const { coins, eggs } = object(initial);
	if (coins !== 50 || (!isDeepStrictEqual(eggs, []) && !isDeepStrictEqual(eggs, {}))) {
		throw new Error("New profile did not contain 50 coins and an empty nest");
	}
	if (!isDeepStrictEqual(reloaded, { coins: 137.5, eggs: { "2": "jade", "6": "golden" } })) {
		throw new Error("Reopened profile did not contain the written coins and egg slots");
	}
	if (dataStoreRecord !== true) throw new Error("No record was written to ree's DataStoreService");
}

interface Run {
	ms: number;
	report?: unknown;
	issue?: string;
}

function held(report: unknown): string {
	if (typeof report !== "object" || report === null) return "no report";
	const { result, message } = (report as { held?: { result?: unknown; message?: unknown } }).held ?? {};
	if (result !== "refused") return typeof result === "string" ? result : "not reported";
	return typeof message === "string" && /already[ _]loaded/i.test(message) ? "refused" : "refused for another reason";
}

function runOnce(adapter: (typeof ADAPTERS)[number]): Run {
	const args = ["run", "--harness", "test/run-e5.luau", "--rojo", "default.project.json",
		"--mode", "play", "--run-context", "server", "--studio", "false", "--load-module", "--offline",
		"--seconds", "10", "--context", JSON.stringify({ Adapter: adapter.id })];
	const start = performance.now();
	const child = spawnSync("ree", args, { cwd: GAME, encoding: "utf8", windowsHide: true, timeout: 30_000 });
	let report: string | undefined;
	let issue: string | undefined;
	try {
		if (child.error) throw child.error;
		if (child.status !== 0) throw new Error(`ree exited with ${child.signal ?? child.status}`);
		report = readReport(child.stdout);
		verifyReport(report);
	} catch (error) {
		issue = String(error);
	}
	const ms = performance.now() - start;
	if (issue) {
		console.error(`${adapter.label} ${issue}`);
		if (child.stdout?.trim()) console.error(child.stdout.trim());
		if (child.stderr?.trim()) console.error(child.stderr.trim());
		return { ms, issue };
	}
	console.log(`${adapter.label} ${report}`);
	return { ms, report: JSON.parse(report!) };
}

function loadWhileSubscribing(): string | undefined {
	const args = ["run", "--harness", "test/run-e5-subscribe.luau", "--rojo", "default.project.json",
		"--mode", "play", "--run-context", "server", "--studio", "false", "--load-module", "--offline", "--seconds", "2"];
	const child = spawnSync("ree", args, { cwd: GAME, encoding: "utf8", windowsHide: true, timeout: 30_000 });
	try {
		if (child.error) throw child.error;
		const run = object(JSON.parse(child.stdout));
		if (child.status === 0 && run.status === "ok" && run.errors === 0 && run.done === true) return undefined;
		const lines = Array.isArray(run.output) ? run.output.map((entry) => String(object(entry).message)) : [];
		return lines.join(" ") || `ree exited with ${child.signal ?? child.status}`;
	} catch (error) {
		return String(error);
	}
}

function runAdapter(adapter: (typeof ADAPTERS)[number]) {
	const runs = Array.from({ length: RUNS }, () => runOnce(adapter));
	const passed = runs.filter((run) => !run.issue);
	const times = passed.map((run) => run.ms).sort((a, b) => a - b);
	return { adapter: adapter.label, pass: passed.length === RUNS, passed: passed.length, medianMs: times[Math.floor(times.length / 2)], runs };
}

async function main(): Promise<void> {
	const version = spawnSync("ree", ["--version"], { cwd: GAME, encoding: "utf8", windowsHide: true });
	if (version.status !== 0) throw new Error(version.error?.message ?? (version.stderr.trim() || "Could not run ree"));
	console.log(`E5 saves trial with ${version.stdout.trim()}.`);
	console.log("Both adapters use ree's in-memory DataStoreService. A fresh ree process starts with an empty store.");
	const compile = await forge(GAME, ["compile"]);
	if (!compile.ok || compile.exitCode !== 0) throw new Error(`Compile failed: ${JSON.stringify(compile)}`);
	const adapters = ADAPTERS.map(runAdapter);
	console.table(adapters.map((row) => ({
		Adapter: row.adapter,
		Passed: `${row.passed} of ${RUNS}`,
		"Median wall time": row.medianMs === undefined ? "none" : `${row.medianMs.toFixed(0)} ms`,
		"Second load of a held profile": [...new Set(row.runs.map((run) => held(run.report)))].join(", "),
	})));
	const subscribeIssue = loadWhileSubscribing();
	console.log(subscribeIssue === undefined
		? "ProfileStore loaded a profile while MessagingService:SubscribeAsync did not return."
		: `ProfileStore did not load a profile while MessagingService:SubscribeAsync did not return. ${subscribeIssue}`);
	const adaptersPass = adapters.every((row) => row.pass);
	const pass = adaptersPass && subscribeIssue === undefined;
	const at = new Date().toISOString();
	mkdirSync(RESULTS, { recursive: true });
	const file = join(RESULTS, `E5-saves-${at.replace(/[:.]/g, "-")}.json`);
	writeFileSync(file, JSON.stringify({ trial: "E5", at, pass, ree: version.stdout.trim(), store: "DataStoreService of ree, in memory", adapters, loadWhileSubscribing: { pass: subscribeIssue === undefined, issue: subscribeIssue } }, undefined, "\t"));
	console.log(`Result written to ${file}`);
	console.log(pass ? "E5 PASS. Both adapters loaded, saved, reloaded and released profiles outside Studio."
		: adaptersPass ? "E5 FAIL. A MessagingService call that does not return blocks the load of a profile."
			: "E5 FAIL. Under the trial rule, save tests run only in Studio.");
	process.exitCode = pass ? 0 : 1;
}

await main().catch((error: unknown) => {
	console.error(`E5 FAIL. ${String(error)}`);
	process.exitCode = 1;
});
