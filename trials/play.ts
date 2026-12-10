/**
 * Plays one scenario in a playtest of the game, in a hidden Roblox Studio.
 *
 *   node play.ts <scenario>          Starts the session, plays, stops the session.
 *   node play.ts <scenario> --keep   Leaves the session running, so the next play starts in seconds.
 *
 * A scenario is a file in `scenarios/`. It drives the running game from outside,
 * with Luau that runs in the server or in the client of the playtest.
 * The game holds no scenario code.
 *
 * The exit code is 0 when every step passed and the game logged no error.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openSession, type Frame, type GameSession, type LogEntry } from "./lib/session.ts";

export interface Game extends Pick<GameSession, "server" | "client" | "logs" | "tool"> {
	/** Runs one named step. A step fails when it throws, and the scenario stops there. */
	step(id: string, run: () => Promise<unknown>): Promise<void>;
	/** Saves a screenshot of the Studio viewport and fails when the frame is blank. */
	screenshot(name: string): Promise<Frame>;
}

export type Scenario = (game: Game) => Promise<void>;

interface StepResult {
	id: string;
	verdict: "PASS" | "FAIL";
	ms: number;
	observed?: unknown;
	note?: string;
}

const TRIALS = dirname(fileURLToPath(import.meta.url));
const GAME = join(TRIALS, "..", "game");
const RESULTS = join(TRIALS, "results");

class StepFailed extends Error {}

/** The levels of the log entries that do not report an error. */
const QUIET_LEVELS = ["OUT", "INFO", "WARN"];

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	const name = args.find((arg) => !arg.startsWith("--"));
	const keep = args.includes("--keep");
	if (!name) {
		console.error("Usage: node play.ts <scenario> [--keep]");
		process.exit(2);
	}

	const scenario = ((await import(pathToFileURL(join(TRIALS, "scenarios", `${name}.ts`)).href)) as { default: Scenario }).default;
	const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
	mkdirSync(RESULTS, { recursive: true });

	const session = await openSession(GAME);
	const steps: StepResult[] = [];
	const frames: Frame[] = [];
	let logs: LogEntry[] = [];
	let playMemoryMb: number[] = [];
	let playtestStartMs = 0;

	const game: Game = {
		server: session.server,
		client: session.client,
		logs: session.logs,
		tool: session.tool,
		async step(id, run) {
			const started = Date.now();
			let result: StepResult;
			try {
				result = { id, verdict: "PASS", ms: 0, observed: await run() };
			} catch (error) {
				result = { id, verdict: "FAIL", ms: 0, note: error instanceof Error ? error.message : String(error) };
			}
			result.ms = Date.now() - started;
			steps.push(result);
			console.log(`  ${result.verdict.padEnd(5)} ${id.padEnd(28)} ${String(result.ms).padStart(6)} ms  ${result.note ?? ""}`);
			if (result.verdict === "FAIL") throw new StepFailed(id);
		},
		async screenshot(label) {
			const frame = await session.screenshot(join(RESULTS, `play-${name}-${stamp}-${label}.png`));
			frames.push(frame);
			return frame;
		},
	};

	let crash: string | undefined;
	let cleanup: string | undefined;
	try {
		const started = Date.now();
		const startedS = started / 1000 - 1;
		await session.startPlaytest();
		playtestStartMs = Date.now() - started;
		try {
			await scenario(game);
		} finally {
			playMemoryMb = session.studioMemoryMb();
			logs = (await session.logs()).filter((entry) => entry.ts >= startedS);
			await session.stopPlaytest();
		}
	} catch (error) {
		if (!(error instanceof StepFailed)) crash = error instanceof Error ? (error.stack ?? error.message) : String(error);
	} finally {
		cleanup = await session.close(keep).then(() => undefined, (error: unknown) => (error instanceof Error ? error.message : String(error)));
	}

	const errors = logs.filter((entry) => !QUIET_LEVELS.includes(entry.level)).map((entry) => entry.message);
	const passed = crash === undefined && cleanup === undefined && steps.length > 0 && steps.every((step) => step.verdict === "PASS") && errors.length === 0;
	const file = join(RESULTS, `play-${name}-${stamp}.json`);
	writeFileSync(
		file,
		JSON.stringify(
			{
				scenario: name,
				at: new Date().toISOString(),
				verdict: passed ? "PASS" : "FAIL",
				sessionStartedHere: session.started,
				openMs: session.openMs,
				playtestStartMs,
				playMemoryMb,
				steps,
				crash,
				cleanup,
				errors,
				frames,
				logs,
			},
			null,
			"\t",
		),
	);

	if (crash) console.log(`The scenario crashed: ${crash}`);
	if (errors.length > 0) console.log(`The game logged ${errors.length} error(s):\n${errors.slice(0, 20).join("\n")}`);
	console.log(`${name}: ${passed ? "PASS" : "FAIL"}`);
	console.log(`Result: ${file}`);
	process.exit(passed ? 0 : 1);
}

await main();
