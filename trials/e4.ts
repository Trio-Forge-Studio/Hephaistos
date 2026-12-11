/**
 * Trial E4, memory.
 *
 * It measures what Roblox Studio costs in memory on this machine, to know how many Studios can run at once.
 *
 *   node e4.ts                   One Studio: closed, open and hidden, then in a playtest.
 *   node e4.ts --second <dir>    Then adds a second hidden Studio, first open and then in a playtest too.
 *                                <dir> is the game folder of another git worktree, with its packages installed.
 *
 * Close Roblox Studio and stop every rbx-forge session first.
 * The script stops the second Studio at once when the available memory stays under 600 MB.
 */
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { forge } from "./lib/forge.ts";
import { studioProcesses, until } from "./lib/processes.ts";
import { openSession, type GameSession } from "./lib/session.ts";
import { GAME } from "./lib/game.ts";
import { nvidiaShaderCacheMb, workingSetSplit, type WorkingSetSplit } from "./lib/working-set.ts";

const TRIALS = dirname(fileURLToPath(import.meta.url));
const RESULTS = join(TRIALS, "results");

const args = process.argv.slice(2);
const SECOND = args.includes("--second") ? resolve(args[args.indexOf("--second") + 1]) : undefined;

/** How long a state rests before the script measures it. */
const SETTLE_MS = 20_000;
/** Under this much available memory for three checks in a row, the second Studio stops. */
const MIN_AVAILABLE_MB = 600;

// Memory

interface StudioMemory {
	pid: number;
	/** The physical memory the process holds now. Part of it is shared with other processes. */
	workingSetMb: number;
	/** The memory that only this process uses, in RAM or in the page file. */
	privateMb: number;
	/** Where the working set comes from, read once per state after the five samples. */
	split?: WorkingSetSplit;
}

interface Memory {
	/** The physical memory that a new process can get without paging. */
	availableMb: number;
	/** The memory that all processes have reserved, in RAM and in the page file. */
	commitUsedMb: number;
	commitLimitMb: number;
	studios: StudioMemory[];
}

const MEMORY_COMMAND = [
	"$os = Get-CimInstance Win32_OperatingSystem",
	"$studios = @(Get-Process RobloxStudioBeta -ErrorAction SilentlyContinue | ForEach-Object { @{ pid = $_.Id; ws = $_.WorkingSet64; private = $_.PrivateMemorySize64 } })",
	"@{ free = $os.FreePhysicalMemory; commitLimit = $os.TotalVirtualMemorySize; commitFree = $os.FreeVirtualMemory; studios = $studios } | ConvertTo-Json -Compress -Depth 4",
].join("; ");

function parseMemory(text: string): Memory {
	const raw = JSON.parse(text) as { free: number; commitLimit: number; commitFree: number; studios: { pid: number; ws: number; private: number }[] | null };
	const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);
	return {
		availableMb: Math.round(raw.free / 1024),
		commitUsedMb: Math.round((raw.commitLimit - raw.commitFree) / 1024),
		commitLimitMb: Math.round(raw.commitLimit / 1024),
		studios: (raw.studios ?? []).map((row) => ({ pid: row.pid, workingSetMb: mb(row.ws), privateMb: mb(row.private) })),
	};
}

const readMemory = () => parseMemory(execFileSync("powershell.exe", ["-NoProfile", "-Command", MEMORY_COMMAND], { encoding: "utf8" }));

function readMemoryAsync(): Promise<Memory> {
	return new Promise((done, fail) => {
		execFile("powershell.exe", ["-NoProfile", "-Command", MEMORY_COMMAND], { encoding: "utf8" }, (error, stdout) => {
			if (error) fail(error);
			else done(parseMemory(stdout));
		});
	});
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

// States

interface State {
	label: string;
	availableMb: number;
	commitUsedMb: number;
	studios: StudioMemory[];
	/** How long the first Studio takes to answer one Luau call, when it is asked. */
	answerMs?: number;
	screenshotMs?: number;
}

const states: State[] = [];

async function measure(label: string, probe?: () => Promise<{ answerMs: number; screenshotMs: number }>): Promise<State> {
	await sleep(SETTLE_MS);
	const samples: Memory[] = [];
	for (let index = 0; index < 5; index++) {
		samples.push(readMemory());
		await sleep(1_000);
	}

	const last = samples[samples.length - 1];
	const state: State = {
		label,
		availableMb: median(samples.map((sample) => sample.availableMb)),
		commitUsedMb: median(samples.map((sample) => sample.commitUsedMb)),
		studios: last.studios.map((studio) => ({
			pid: studio.pid,
			workingSetMb: median(samples.map((sample) => sample.studios.find((row) => row.pid === studio.pid)?.workingSetMb ?? studio.workingSetMb)),
			privateMb: median(samples.map((sample) => sample.studios.find((row) => row.pid === studio.pid)?.privateMb ?? studio.privateMb)),
		})),
	};

	for (const studio of state.studios) {
		try {
			studio.split = workingSetSplit(studio.pid);
		} catch {
			// The process may end between the samples and this read, as the second Studio does when the guard stops it.
		}
	}

	if (probe) {
		const probes = [await probe(), await probe(), await probe()];
		state.answerMs = median(probes.map((row) => row.answerMs));
		state.screenshotMs = median(probes.map((row) => row.screenshotMs));
	}

	states.push(state);
	const studios = state.studios.map((studio) => `${studio.workingSetMb} MB working set, ${studio.privateMb} MB private`).join(" and ");
	const answer = state.answerMs === undefined ? "" : `, answer ${Math.round(state.answerMs)} ms, screenshot ${Math.round(state.screenshotMs ?? 0)} ms`;
	console.log(`  ${label.padEnd(46)} available ${String(state.availableMb).padStart(5)} MB, commit ${state.commitUsedMb} MB${studios ? `, Studio ${studios}` : ""}${answer}`);
	for (const studio of state.studios) {
		if (!studio.split) continue;
		const { residentMb, mappedFiles } = studio.split;
		const largest = mappedFiles[0] ? `, largest mapped file ${mappedFiles[0].file} with ${mappedFiles[0].residentMb} MB` : "";
		console.log(`  ${"".padEnd(46)} Studio ${studio.pid}: resident private ${residentMb.private} MB, images ${residentMb.image} MB, mapped files ${residentMb.mapped} MB${largest}`);
	}
	return state;
}

function probeOf(session: GameSession, inPlaytest: boolean) {
	return async () => {
		const started = performance.now();
		if (inPlaytest) await session.server("return 1");
		else await session.tool("execute_luau", { code: "return 1" });
		const answered = performance.now();
		await session.screenshot(join(RESULTS, "e4-probe.png"));
		return { answerMs: answered - started, screenshotMs: performance.now() - answered };
	};
}

// The second Studio

interface SecondStudio {
	/** True when the script stopped the second Studio because the available memory stayed too low. */
	stoppedForMemory: boolean;
	stoppedAfterMs?: number;
	/** The available memory and the Studio processes, every two seconds from the launch of the second Studio. */
	trace: { atMs: number; availableMb: number; studioWorkingSetsMb: number[] }[];
}

async function withSecondStudio(first: GameSession, firstInstance: string, dir: string): Promise<SecondStudio> {
	const second = (...forgeArgs: string[]) => forge(dir, forgeArgs);
	const launched = performance.now();
	const result: SecondStudio = { stoppedForMemory: false, trace: [] };
	let low = 0;

	const guard = setInterval(() => {
		readMemoryAsync()
			.then((memory) => {
				const atMs = Math.round(performance.now() - launched);
				result.trace.push({ atMs, availableMb: memory.availableMb, studioWorkingSetsMb: memory.studios.map((studio) => studio.workingSetMb) });
				low = memory.availableMb < MIN_AVAILABLE_MB ? low + 1 : 0;
				if (low >= 3 && !result.stoppedForMemory) {
					result.stoppedForMemory = true;
					result.stoppedAfterMs = atMs;
					console.log(`  The available memory stayed under ${MIN_AVAILABLE_MB} MB for three checks. Stopping the second Studio after ${Math.round(atMs / 1000)} s.`);
					void second("down");
				}
			})
			.catch(() => undefined);
	}, 2_000);

	try {
		const up = await second("up", "--studio", "--desktop", "hidden");
		if (result.stoppedForMemory) return result;
		if (!up.ok) throw new Error(`The second Studio did not start: ${JSON.stringify(up.error)}`);
		await measure("first in a playtest, second open", probeOf(first, true));
		if (result.stoppedForMemory) return result;

		const secondInstance = await until(async () => {
			const reply = await first.tool("get_connected_instances");
			const rows = (reply.json as { instances?: Record<string, unknown>[] } | null)?.instances ?? [];
			const ids = rows.map((row) => [row.id, row.instance_id, row.instanceId].find((value) => typeof value === "string") as string | undefined);
			return ids.find((id) => id !== undefined && id !== firstInstance);
		}, 90_000, 1_000);
		if (!secondInstance) throw new Error("The second Studio did not register with the robloxstudio-mcp server");

		const start = await first.tool("solo_playtest", { action: "start", mode: "play", instance_id: secondInstance });
		if (start.isError) throw new Error(`The playtest of the second Studio did not start: ${start.text.slice(0, 600)}`);
		if (!result.stoppedForMemory) await measure("both in a playtest", probeOf(first, true));
		await first.tool("solo_playtest", { action: "stop", instance_id: secondInstance }).catch(() => undefined);
	} finally {
		clearInterval(guard);
		await second("down");
	}
	return result;
}

// Main

async function main(): Promise<void> {
	if (studioProcesses().length > 0) throw new Error("Close Roblox Studio first.");
	if ((await forge(GAME, ["status"])).ok) throw new Error("An rbx-forge session runs for the game. Run `bun x forge down` first.");
	if (SECOND && (await forge(SECOND, ["status"])).ok) throw new Error(`An rbx-forge session runs in ${SECOND}. Stop it first.`);
	mkdirSync(RESULTS, { recursive: true });

	const shaderCacheMb = nvidiaShaderCacheMb();
	console.log(`E4 memory${SECOND ? `, with a second Studio from ${SECOND}` : ""}`);
	if (shaderCacheMb !== undefined) console.log(`  NVIDIA shader cache on disk: ${shaderCacheMb} MB`);
	await measure("no Studio");

	const session = await openSession(GAME);
	let second: SecondStudio | undefined;
	let failure: string | undefined;
	try {
		await measure("one Studio open and hidden", probeOf(session, false));
		await session.startPlaytest();
		await session.server("return 1", { waitUntil: '#game:GetService("Players"):GetPlayers() > 0', timeoutS: 60 });
		await measure("one Studio in a playtest", probeOf(session, true));
		if (SECOND) {
			second = await withSecondStudio(session, session.instanceId ?? "", SECOND);
			const lowest = Math.min(...second.trace.map((row) => row.availableMb));
			console.log(`  The lowest available memory while the second Studio ran was ${lowest} MB.`);
		}
	} catch (error) {
		failure = error instanceof Error ? error.message : String(error);
		console.log(`  The run stopped early: ${failure}`);
	} finally {
		await session.stopPlaytest().catch(() => undefined);
		await session.close().catch((error: unknown) => {
			failure ??= error instanceof Error ? error.message : String(error);
		});
	}

	await measure("no Studio, after the run");

	const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
	const file = join(RESULTS, `E4-memory-${stamp}.json`);
	writeFileSync(file, JSON.stringify({ trial: "E4", at: new Date().toISOString(), secondGame: SECOND ?? null, nvidiaShaderCacheMb: shaderCacheMb ?? null, second, failure, states }, null, "\t"));
	console.log(`Result: ${file}`);
	process.exit(failure ? 1 : 0);
}

await main();
