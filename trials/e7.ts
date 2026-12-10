/**
 * Trial E7, a raid between two clients of the compiled game in offline ree.
 * Run from trials/ with `node e7.ts`. Compiling the game is outside the timings.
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
const VICTIM = 41;
const RAIDER = 93;
const STEPS = [
	"joined", "bought", "victim-deposited", "locked", "locked-steal-rejected",
	"unlocked", "stolen", "raid-deposited", "sold",
];
const LIMITS = [
	"The harness stocks a stall, moves both characters on the server, and raises Buy.Triggered and Steal.Triggered there.",
	"The clients run the game's player scripts and receive injected button events. No Roblox default player scripts, rendering, or mouse input.",
	"One offline ree process emulates replication. No real network, Roblox server, or Studio client.",
];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readReport(stdout: string, exitCode: number | null): unknown {
	const summary: unknown = JSON.parse(stdout);
	if (!isRecord(summary) || !Array.isArray(summary.output)) throw new Error("Missing ree summary");
	const output = summary.output.filter(isRecord);
	if (exitCode !== 0 || summary.status !== "ok" || summary.errors !== 0 || summary.done !== true
		|| summary.runContext !== "loopback") {
		const lastStep = output.findLast(({ message }) => typeof message === "string" && message.startsWith("@e7 step "));
		const errors = output.filter(({ kind }) => kind === "error").map(({ message }) => message);
		throw new Error([
			`ree did not finish the loopback harness cleanly (exit ${exitCode}, ${summary.errors} errors).`,
			lastStep?.message, ...errors,
		].filter(Boolean).join(" "));
	}
	const { loopback } = summary;
	if (!isRecord(loopback) || loopback.latency !== 1 || !Array.isArray(loopback.clients)
		|| !isDeepStrictEqual(loopback.clients.filter(isRecord).map(({ userId }) => userId).sort(), [VICTIM, RAIDER])) {
		throw new Error("Expected players 41 and 93 in loopback with a one-frame delay");
	}
	const reports = output
		.filter(({ side }) => side === "server")
		.map(({ message }) => message)
		.filter((message): message is string => typeof message === "string" && message.startsWith("@e7 {"));
	if (reports.length !== 1) throw new Error("Expected one completed @e7 report from the server");
	return JSON.parse(reports[0].slice(4));
}

function readPlayer(value: unknown, userId: number) {
	if (!isRecord(value) || value.userId !== userId || typeof value.beforeSale !== "number"
		|| typeof value.afterSale !== "number" || !Array.isArray(value.toasts)
		|| !value.toasts.every((toast: unknown) => typeof toast === "string")) {
		throw new Error(`Invalid report for player ${userId}`);
	}
	return { beforeSale: value.beforeSale, afterSale: value.afterSale, toasts: value.toasts };
}

function verifyReport(report: unknown) {
	if (!isRecord(report) || !isDeepStrictEqual(report.steps, STEPS)) {
		throw new Error("Expected both clients to match the server world at all nine steps");
	}
	const victim = readPlayer(report.victim, VICTIM);
	const raider = readPlayer(report.raider, RAIDER);
	if (victim.beforeSale !== victim.afterSale || raider.afterSale - raider.beforeSale !== 12.5) {
		throw new Error("Expected only the raider's wallet to gain 12.5 coins from the sale");
	}
	if (!isDeepStrictEqual(victim.toasts, ["A raider stole your Plain egg."])
		|| !isDeepStrictEqual(raider.toasts, ["Raid complete. Plain egg secured!"])) {
		throw new Error(`Wrong toast recipients. Player ${VICTIM} got ${JSON.stringify(victim.toasts)}. Player ${RAIDER} got ${JSON.stringify(raider.toasts)}.`);
	}
	return { victim, raider };
}

type Run =
	| { pass: true; ms: number; report: unknown }
	| { pass: false; ms: number; issue: string; report: unknown };

function runOnce(index: number): Run {
	const profiles = [VICTIM, RAIDER].map((userId) => ({ identity: { userId } }));
	const args = ["run", "--harness", "test/run-e7.luau", "--rojo", "default.project.json",
		"--run-context", "loopback", "--client-profile", JSON.stringify(profiles),
		"--offline", "--physics", "on", "--seconds", "30"];
	const start = performance.now();
	const child = spawnSync("ree", args, { cwd: GAME, encoding: "utf8", windowsHide: true, timeout: 30_000 });
	let report: unknown;
	try {
		if (child.error) throw child.error;
		if (!child.stdout?.trim()) throw new Error(child.stderr?.trim() || "ree printed no summary");
		report = readReport(child.stdout, child.status);
		const { victim, raider } = verifyReport(report);
		const ms = performance.now() - start;
		console.log(`Run ${index} PASS (${ms.toFixed(0)} ms). Both clients matched at ${STEPS.length} steps. Sale balances were ${victim.beforeSale} to ${victim.afterSale} for player ${VICTIM} and ${raider.beforeSale} to ${raider.afterSale} for player ${RAIDER}. Each client received only its own raid toast.`);
		return { pass: true, ms, report };
	} catch (error) {
		const ms = performance.now() - start;
		const issue = error instanceof Error ? error.message : String(error);
		console.error(`Run ${index} FAIL (${ms.toFixed(0)} ms). ${issue}`);
		return { pass: false, ms, issue, report };
	}
}

async function main(): Promise<void> {
	const version = spawnSync("ree", ["--version"], { cwd: GAME, encoding: "utf8", windowsHide: true });
	if (version.status !== 0) throw new Error(version.error?.message ?? (version.stderr.trim() || "Could not run ree"));
	const ree = version.stdout.trim();
	console.log(`E7 two-client raid with ${ree}.`);
	console.log("Loopback replication uses a one-frame delay.");
	for (const limit of LIMITS) console.log(limit);

	const compile = await forge(GAME, ["compile"]);
	if (!compile.ok || compile.exitCode !== 0) throw new Error(`Compile failed: ${JSON.stringify(compile)}`);
	const runs = Array.from({ length: RUNS }, (_, index) => runOnce(index + 1));
	const passed = runs.filter((run) => run.pass).length;
	const pass = passed === RUNS;
	const times = runs.map((run) => run.ms).sort((a, b) => a - b);
	const medianMs = times[Math.floor(times.length / 2)];
	const rangeMs = [times[0], times[times.length - 1]];
	const at = new Date().toISOString();
	const result = { trial: "E7", at, ree, pass, passed, medianMs, rangeMs, latencyFrames: 1, limits: LIMITS, runs };
	mkdirSync(RESULTS, { recursive: true });
	const file = join(RESULTS, `E7-two-clients-${at.replace(/[:.]/g, "-")}.json`);
	writeFileSync(file, JSON.stringify(result, undefined, "\t"));
	console.log(`Result written to ${file}`);
	console.log(`E7 ${pass ? "PASS" : "FAIL"}. ${passed} of ${RUNS} runs passed. Median wall time ${medianMs.toFixed(0)} ms (range ${rangeMs.map((ms) => ms.toFixed(0)).join(" to ")} ms), from ree launch through verdict, excluding compilation.`);
	process.exitCode = pass ? 0 : 1;
}

await main().catch((error: unknown) => {
	console.error(`E7 FAIL. ${String(error)}`);
	process.exitCode = 1;
});
