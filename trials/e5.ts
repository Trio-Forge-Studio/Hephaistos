/**
 * Trial E5, a save and reload through each adapter in a fresh offline ree server.
 * Run from trials/ with `node e5.ts`. Compiling the game is outside the timings.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { forge } from "./lib/forge.ts";

const GAME = fileURLToPath(new URL("../game/", import.meta.url));
const ADAPTERS = [
	{ id: "profile-store", package: "@rbxts/profile-store@1.0.3" },
	{ id: "data-forge", package: "@rbxts/dataforge@0.4.1" },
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

function runAdapter(adapter: (typeof ADAPTERS)[number]) {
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
	const elapsed = performance.now() - start;
	if (issue) {
		console.error(`${adapter.package} ${issue}`);
		if (child.stdout?.trim()) console.error(child.stdout.trim());
		if (child.stderr?.trim()) console.error(child.stderr.trim());
	} else {
		console.log(`${adapter.package} ${report}`);
	}
	return { Adapter: adapter.package, Verdict: issue ? "FAIL" : "PASS", "Wall time": `${elapsed.toFixed(1)} ms` };
}

async function main(): Promise<void> {
	const version = spawnSync("ree", ["--version"], { cwd: GAME, encoding: "utf8", windowsHide: true });
	if (version.status !== 0) throw new Error(version.error?.message ?? (version.stderr.trim() || "Could not run ree"));
	console.log(`E5 saves trial with ${version.stdout.trim()}.`);
	console.log("Both adapters use ree's in-memory DataStoreService. A fresh ree process starts with an empty store.");
	const compile = await forge(GAME, ["compile"]);
	if (!compile.ok || compile.exitCode !== 0) throw new Error(`Compile failed: ${JSON.stringify(compile)}`);
	const rows = ADAPTERS.map(runAdapter);
	console.table(rows);
	const pass = rows.every(({ Verdict }) => Verdict === "PASS");
	console.log(pass ? "E5 PASS. Both adapters loaded, saved, reloaded and released profiles outside Studio."
		: "E5 FAIL. Under the trial rule, save tests run only in Studio.");
	process.exitCode = pass ? 0 : 1;
}

await main().catch((error: unknown) => {
	console.error(`E5 FAIL. ${String(error)}`);
	process.exitCode = 1;
});
