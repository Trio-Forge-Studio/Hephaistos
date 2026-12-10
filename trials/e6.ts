import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { forge } from "./lib/forge.ts";

const GAME = fileURLToPath(new URL("../game/", import.meta.url));
const RESULTS = fileURLToPath(new URL("./results/", import.meta.url));
const RUNS = 3;
const PLAIN_IN_SLOT_1 = { "1": "plain" };
const REE_ARGS = ["run", "--harness", "test/run-e6.luau", "--rojo", "default.project.json",
	"--mode", "play", "--run-context", "server", "--studio", "false", "--offline", "--seconds", "20"];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown, label: string): Record<string, unknown> {
	if (!isRecord(value)) throw new Error(`Expected a JSON object for ${label}`);
	return value;
}

function readReport(stdout: string): Record<string, unknown> {
	const run = record(JSON.parse(stdout), "ree run");
	if (run.status !== "ok" || run.errors !== 0 || run.done !== true || run.runContext !== "server"
		|| !Array.isArray(run.output)) {
		throw new Error("ree did not finish the server harness cleanly");
	}
	const reports: string[] = [];
	for (const entry of run.output) {
		const { message } = record(entry, "ree output");
		if (typeof message === "string" && message.startsWith("@e6 ")) reports.push(message.slice(4));
	}
	const [report] = reports;
	if (reports.length !== 1 || report === undefined) throw new Error("Expected one @e6 report from ree");
	return record(JSON.parse(report), "E6 report");
}

function verifyReport(report: Record<string, unknown>): string[] {
	const issues: string[] = [];
	const placed = record(report.placed, "placed egg case");
	const placedBefore = record(placed.before, "nest before leaving");
	if (typeof placedBefore.coins !== "number" || placedBefore.coins <= 25 || placedBefore.coins === 50
		|| !isDeepStrictEqual(placedBefore.eggs, PLAIN_IN_SLOT_1) || !isDeepStrictEqual(placed.after, placedBefore)) {
		issues.push(`placed: expected earned coins and a plain egg in slot 1 to survive, saw ${JSON.stringify(placed)}`);
	}

	const bought = record(report.bought, "bought egg case");
	const boughtBefore = record(bought.before, "nest while carrying a purchase");
	const boughtAfter = record(bought.after, "nest after rejoining with a purchase");
	if (typeof bought.coinsBeforePurchase !== "number" || boughtBefore.coins !== bought.coinsBeforePurchase - 25
		|| bought.carriedKind !== "plain" || !isDeepStrictEqual(boughtBefore.eggs, PLAIN_IN_SLOT_1)
		|| boughtAfter.coins !== boughtBefore.coins || !isDeepStrictEqual(boughtAfter.eggs, { "1": "plain", "2": "plain" })) {
		issues.push(`bought: expected the post-purchase balance and the carried egg in slot 2, saw ${JSON.stringify(bought)}`);
	}

	const raid = record(report.raid, "raid case");
	const raidBefore = record(raid.before, "victim nest during the raid");
	const raidAfter = record(raid.after, "victim nest after rejoining");
	const raiderAfter = record(raid.raiderAfter, "raider nest after the victim rejoined");
	const raiderEggs = raiderAfter.eggs;
	if (raid.carriedKind !== "plain" || typeof raidBefore.coins !== "number" || raidAfter.coins !== raidBefore.coins
		|| !isDeepStrictEqual(raidAfter.eggs, PLAIN_IN_SLOT_1) || raid.raiderStillCarrying !== false
		|| (!isDeepStrictEqual(raiderEggs, []) && !isDeepStrictEqual(raiderEggs, {}))) {
		issues.push(`raid: expected the stolen egg back in slot 1 and gone from the raider, saw ${JSON.stringify(raid)}`);
	}

	const early = record(report.early, "early removal case");
	const earlyBefore = record(early.before, "nest before the early removal");
	const earlyAfter = record(early.after, "nest after rejoining from an early removal");
	if (early.inPlayersAtRemoval !== true || !isDeepStrictEqual(earlyBefore.eggs, PLAIN_IN_SLOT_1)
		|| earlyAfter.coins !== earlyBefore.coins || !isDeepStrictEqual(earlyAfter.eggs, { "1": "plain", "2": "plain" })) {
		issues.push(`early: expected the carried egg in slot 2 after a removal that fired with the player still in Players, saw ${JSON.stringify(early)}`);
	}

	const respawn = record(report.respawn, "respawn case");
	const respawnAfter = record(respawn.after, "nest after a respawn with a bought egg in hand");
	if (respawn.respawned !== true || respawnAfter.coins !== 25
		|| (!isDeepStrictEqual(respawnAfter.eggs, []) && !isDeepStrictEqual(respawnAfter.eggs, {}))) {
		issues.push(`respawn: expected the bought egg gone and 25 coins after a new character, saw ${JSON.stringify(respawn)}`);
	}

	for (const [name, scenario] of Object.entries({ placed, bought, raid })) {
		const leave = record(scenario.leave, `${name} leave`);
		if (!Array.isArray(leave.events) || leave.events.length !== 2
			|| !leave.events.includes("CharacterRemoving") || !leave.events.includes("PlayerRemoving")
			|| typeof leave.inPlayersAtCharacterRemoving !== "boolean") {
			issues.push(`${name}: expected both leave events, saw ${JSON.stringify(leave)}`);
		}
	}
	return issues;
}

function runOnce(index: number) {
	const start = performance.now();
	const child = spawnSync("ree", REE_ARGS, { cwd: GAME, encoding: "utf8", windowsHide: true, timeout: 30_000 });
	let report: Record<string, unknown> | undefined;
	let issues: string[];
	try {
		if (child.error) throw child.error;
		if (child.status !== 0) throw new Error(`ree exited with ${child.signal ?? child.status}`);
		report = readReport(child.stdout);
		issues = verifyReport(report);
	} catch (error) {
		issues = [String(error)];
		if (child.stdout?.trim()) console.error(child.stdout.trim());
		if (child.stderr?.trim()) console.error(child.stderr.trim());
	}
	const ms = performance.now() - start;
	console.log(`Run ${index}: ${issues.length === 0 ? "PASS" : "FAIL"} in ${ms.toFixed(0)} ms`);
	for (const issue of issues) console.error(issue);
	return { ms, report, issues };
}

async function main(): Promise<void> {
	const version = spawnSync("ree", ["--version"], { cwd: GAME, encoding: "utf8", windowsHide: true });
	if (version.status !== 0) throw new Error(version.error?.message ?? (version.stderr.trim() || "Could not run ree"));
	console.log(`E6 rejoin trial with ${version.stdout.trim()}.`);

	const compile = await forge(GAME, ["compile"]);
	if (!compile.ok || compile.exitCode !== 0) throw new Error(`Compile failed: ${JSON.stringify(compile)}`);
	const runs = Array.from({ length: RUNS }, (_, index) => runOnce(index + 1));
	const passed = runs.filter((run) => run.issues.length === 0).length;
	const pass = passed === RUNS;
	const times = runs.map((run) => run.ms).sort((a, b) => a - b);
	const timing = { minMs: Math.min(...times), medianMs: times[Math.floor(times.length / 2)], maxMs: Math.max(...times) };
	const at = new Date().toISOString();
	mkdirSync(RESULTS, { recursive: true });
	const file = join(RESULTS, `E6-rejoin-${at.replace(/[:.]/g, "-")}.json`);
	writeFileSync(file, JSON.stringify({ trial: "E6", at, pass, ree: version.stdout.trim(), timing, runs }, undefined, "\t"));
	console.log(`Result written to ${file}`);
	console.log(`E6 ${pass ? "PASS" : "FAIL"}. ${passed} of ${RUNS} runs passed all five cases.`);
	process.exitCode = pass ? 0 : 1;
}

await main().catch((error: unknown) => {
	console.error(`E6 FAIL. ${String(error)}`);
	process.exitCode = 1;
});
