/**
 * Trial E1, the Studio loop.
 *
 * It checks that rbx-forge starts a hidden Roblox Studio, that Rojo connects without a click,
 * that an edit reaches Studio, and that robloxstudio-mcp works in that hidden Studio.
 *
 *   node e1.ts setup       Installs the robloxstudio-mcp plugin, then does one visible run.
 *                          Accept the prompts that Studio shows during this run.
 *   node e1.ts             Does three hidden runs from a cold start and gives the verdict.
 *   node e1.ts --runs 1    Does one hidden run.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { forge, type ForgeResult, type ForgeStatus } from "./lib/forge.ts";
import { countColours } from "./lib/png.ts";
import { connectStudioTools, serverEntry, type StudioTools } from "./lib/studio.ts";
import { watchStudioWindows, type WindowWatch } from "./lib/windows.ts";

type Verdict = "PASS" | "FAIL" | "INCONCLUSIVE";
type Mode = "setup" | "hidden";

interface Outcome {
	verdict: Verdict;
	observed: Record<string, unknown>;
	note?: string;
}

interface CheckResult extends Outcome {
	id: string;
	ms: number;
}

interface Run {
	mode: Mode;
	index: number;
	stamp: string;
	forge(...args: string[]): Promise<ForgeResult>;
	studio: StudioTools;
	windows: WindowWatch;
	/** Facts that one check learns and a later check reads. */
	facts: { up?: ForgeResult; instanceId?: string; launchDoneMs?: number };
}

interface Check {
	id: string;
	/** Checks that must pass first. When one did not, this check is INCONCLUSIVE. */
	needs: string[];
	run(run: Run): Promise<Outcome>;
}

const TRIALS = dirname(fileURLToPath(import.meta.url));
const GAME = join(TRIALS, "..", "game");
const RESULTS = join(TRIALS, "results");
const MARKER_FILE = join(GAME, "src", "shared", "e1-marker.ts");
const PLACE_LOCK = join(GAME, "game.rbxl.lock");
const PLUGINS = join(process.env.LOCALAPPDATA ?? "", "Roblox", "Plugins");
const BUNDLED_MCP_PLUGIN = join(dirname(serverEntry), "..", "studio-plugin", "MCPPlugin.rbxmx");

/** A real frame has many colours. A blank one has one. */
const MIN_COLOURS = 16;
/**
 * The checks that decide the verdict of E1.
 * The script reports `screenshot-play` and `quiet-launch` too, and they do not decide it.
 */
const REQUIRED = ["hidden-start", "auto-connect", "mcp-connects", "edit-arrives", "screenshot-edit", "clean-stop", "stayed-hidden"];

const pass = (observed: Record<string, unknown>, note?: string): Outcome => ({ verdict: "PASS", observed, note });
const fail = (observed: Record<string, unknown>, note: string): Outcome => ({ verdict: "FAIL", observed, note });

// Processes

interface ProcessRow {
	pid: number;
	memoryMb: number;
}

function processes(imageName: string): ProcessRow[] {
	const csv = execFileSync("tasklist", ["/FI", `IMAGENAME eq ${imageName}`, "/FO", "CSV", "/NH"], { encoding: "utf8" });
	return csv
		.split(/\r?\n/)
		.filter((line) => line.startsWith('"'))
		.map((line) => line.slice(1, -1).split('","'))
		.map((cells) => ({ pid: Number(cells[1]), memoryMb: Math.round(Number(cells[4].replace(/\D/g, "")) / 1024) }));
}

const studioProcesses = () => processes("RobloxStudioBeta.exe");

async function until<T>(read: () => Promise<T | undefined> | T | undefined, timeoutMs: number, everyMs = 250): Promise<T | undefined> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const value = await read();
		if (value !== undefined) return value;
		if (Date.now() >= deadline) return undefined;
		await sleep(everyMs);
	}
}

// Versions

function versions(): Record<string, string> {
	const packageVersion = (path: string) => (JSON.parse(readFileSync(path, "utf8")) as { version: string }).version;
	const output = (command: string, args: string[], cwd = GAME) => {
		try {
			return execFileSync(command, args, { cwd, encoding: "utf8" }).trim();
		} catch {
			return "unknown";
		}
	};

	const studioCommand = output("reg", ["query", "HKCU\\Software\\Classes\\roblox-studio\\shell\\open\\command", "/ve"]);
	const studioPath = /"([^"]+RobloxStudioBeta\.exe)"/i.exec(studioCommand)?.[1];
	const studio = studioPath
		? output("powershell.exe", ["-NoProfile", "-Command", `(Get-Item '${studioPath}').VersionInfo.FileVersion`])
		: "not found";

	return {
		node: process.version,
		bun: output("bun", ["--version"]),
		rojo: output("rojo", ["--version"]),
		robloxTs: packageVersion(join(GAME, "node_modules", "roblox-ts", "package.json")),
		rbxForge: packageVersion(join(GAME, "node_modules", "rbx-forge", "package.json")),
		robloxstudioMcp: packageVersion(join(dirname(serverEntry), "..", "package.json")),
		studio: studio.replace(/,\s*/g, "."),
	};
}

// Reading Studio

async function readMarkerInStudio(run: Run): Promise<string> {
	const reply = await run.studio.call("execute_luau", {
		code: [
			'local folder = game:GetService("ReplicatedStorage"):FindFirstChild("TS")',
			'local module = folder and folder:FindFirstChild("e1-marker")',
			'return module and module.Source or "E1_MARKER_MISSING"',
		].join("\n"),
		...(run.facts.instanceId ? { instance_id: run.facts.instanceId } : {}),
	});
	return reply.text;
}

async function screenshot(run: Run, name: string): Promise<Outcome> {
	const reply = await run.studio.call("capture_screenshot", {
		format: "png",
		...(run.facts.instanceId ? { instance_id: run.facts.instanceId } : {}),
	});
	const image = reply.images[0];
	if (reply.isError || !image) return fail({ reply: reply.text.slice(0, 600) }, "The tool returned no image");

	const file = join(RESULTS, `E1-${run.stamp}-run${run.index}-${name}.png`);
	writeFileSync(file, image.data);

	const colours = countColours(image.data);
	const observed = { ...colours, file, reply: reply.text.slice(0, 400) };
	return colours.distinct >= MIN_COLOURS
		? pass(observed)
		: fail(observed, `The frame has ${colours.distinct} colours, so it is blank`);
}

// Checks

const checks: Check[] = [
	{
		id: "preflight",
		needs: [],
		async run(run) {
			const studios = studioProcesses();
			const status = await run.forge("status");
			const pluginFiles = existsSync(PLUGINS)
				? readdirSync(PLUGINS, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name)
				: [];
			const bundled = readFileSync(BUNDLED_MCP_PLUGIN);
			const mcpPlugin = pluginFiles.find((name) => readFileSync(join(PLUGINS, name)).equals(bundled));

			const observed = {
				studioProcesses: studios.length,
				forgeSession: status.ok ? "running" : status.error?.code,
				mcpPluginFile: mcpPlugin ?? null,
				pluginsFolder: pluginFiles,
			};

			if (studios.length > 0) return fail(observed, "Close every Roblox Studio before the trial");
			if (status.ok) return fail(observed, "An rbx-forge session already runs for the game. Run `forge down` first");
			if (!mcpPlugin) return fail(observed, "The robloxstudio-mcp plugin of the fixed version is not installed. Run `node e1.ts setup`");
			return pass(observed);
		},
	},
	{
		id: "hidden-start",
		needs: ["preflight"],
		async run(run) {
			const desktop = run.mode === "setup" ? "user" : "hidden";
			const up = await run.forge("up", "--studio", "--desktop", desktop);
			run.facts.up = up;
			run.facts.launchDoneMs = run.windows.elapsedMs();
			if (!up.ok) {
				// Studio updates itself when it starts. The process that forge launched then exits and the installer takes over.
				const updating = processes("RobloxStudioInstaller.exe").length > 0;
				return fail(
					{ error: up.error, messages: up.messages, ms: up.ms, studioInstallerRunning: updating },
					updating ? "Roblox Studio started an update during the launch" : "`forge up --studio` failed",
				);
			}

			const status = (await run.forge("status")).data as ForgeStatus;
			const studio = status.services.studio;
			const observed = {
				upMs: up.ms,
				status: studio.status,
				origin: studio.origin,
				desktop: studio.desktop,
				rojo: status.services.rojo,
				visibleWindows: run.windows.visibleNow(),
				studioMemoryMb: studioProcesses().map((row) => row.memoryMb),
			};

			if (studio.status !== "open" || studio.origin !== "forge") return fail(observed, "Studio is not open as a Studio that forge started");
			if (studio.desktop !== desktop) return fail(observed, `Studio is on the "${studio.desktop}" desktop, not "${desktop}"`);
			if (run.mode === "hidden" && observed.visibleWindows > 0) return fail(observed, "A Studio window is visible");
			return pass(observed);
		},
	},
	{
		id: "auto-connect",
		needs: ["hidden-start"],
		async run(run) {
			// With its patched Rojo plugin, `forge up --studio` returns only after the first sync.
			// With any other plugin it returns earlier and prints a warning that asks for a manual connection.
			const messages = run.facts.up?.messages ?? [];
			const warnings = messages.filter((line) => line.type === "warning");
			const observed = { messages, warnings: warnings.length };
			return warnings.length === 0
				? pass(observed)
				: fail(observed, "forge printed a warning during the Studio launch");
		},
	},
	{
		id: "mcp-connects",
		needs: ["hidden-start"],
		async run(run) {
			const started = Date.now();
			const timeoutMs = run.mode === "setup" ? 300_000 : 90_000;
			let last: unknown = null;

			const instances = await until(async () => {
				const reply = await run.studio.call("get_connected_instances");
				last = reply.json;
				const rows = (reply.json as { instances?: { id?: string; instance_id?: string }[] } | null)?.instances ?? [];
				return rows.length > 0 ? rows : undefined;
			}, timeoutMs, 1_000);

			const observed = { ms: Date.now() - started, reply: last };
			if (!instances) return fail(observed, "No Studio registered with the robloxstudio-mcp server");
			if (instances.length > 1) return fail(observed, "More than one Studio registered");

			const first = instances[0] as Record<string, unknown>;
			const id = [first.id, first.instance_id, first.instanceId].find((value) => typeof value === "string") as string | undefined;
			run.facts.instanceId = id;
			return pass({ ...observed, instanceId: id ?? null });
		},
	},
	{
		id: "edit-arrives",
		needs: ["mcp-connects"],
		async run(run) {
			const observed: Record<string, unknown> = {};

			for (const step of ["create", "modify"] as const) {
				const token = `e1-${step}-${run.stamp}-${run.index}-${Math.random().toString(36).slice(2, 10)}`;
				const started = Date.now();
				writeFileSync(MARKER_FILE, `export const E1_MARKER = "${token}";\n`);

				const build = await run.forge("status", "--wait");
				const errors = (build.data as ForgeStatus | null)?.services.compiler.lastBuild?.errors;
				observed[`${step}BuildMs`] = Date.now() - started;
				if (!build.ok || errors !== 0) return fail({ ...observed, error: build.error, errors }, `The build of the ${step} edit failed`);

				const seen = await until(async () => ((await readMarkerInStudio(run)).includes(token) ? true : undefined), 15_000);
				observed[`${step}ArrivesMs`] = Date.now() - started;
				if (!seen) return fail({ ...observed, studioHas: (await readMarkerInStudio(run)).slice(0, 300) }, `The ${step} edit did not reach Studio in 15 s`);
			}

			const started = Date.now();
			rmSync(MARKER_FILE);
			const gone = await until(async () => ((await readMarkerInStudio(run)).includes("E1_MARKER_MISSING") ? true : undefined), 15_000);
			observed.deleteArrivesMs = Date.now() - started;
			if (!gone) return fail(observed, "The deleted file is still a script in Studio after 15 s");

			return pass(observed);
		},
	},
	{
		id: "screenshot-edit",
		needs: ["mcp-connects"],
		run: (run) => screenshot(run, "edit"),
	},
	{
		id: "screenshot-play",
		needs: ["mcp-connects"],
		async run(run) {
			const target = run.facts.instanceId ? { instance_id: run.facts.instanceId } : {};
			const start = await run.studio.call("solo_playtest", { action: "start", mode: "play", ...target });
			const observed: Record<string, unknown> = { start: start.text.slice(0, 600) };

			try {
				if (start.isError) return fail(observed, "The playtest did not start");

				const logs = await until(async () => {
					const reply = await run.studio.call("get_runtime_logs", { filter: "Hephaistos game", ...target });
					return reply.text.includes("server started") ? reply.text : undefined;
				}, 30_000, 1_000);
				observed.gameLogs = logs?.slice(0, 600) ?? null;
				observed.studioMemoryMb = studioProcesses().map((row) => row.memoryMb);

				const frame = await screenshot(run, "play");
				Object.assign(observed, frame.observed);
				if (frame.verdict !== "PASS") return fail(observed, frame.note ?? "The playtest frame is blank");
				if (!logs) return fail(observed, "The server script of the game printed nothing during the playtest");
				return pass(observed);
			} finally {
				const stop = await run.studio.call("solo_playtest", { action: "stop", ...target }).catch((error) => ({ text: String(error) }));
				observed.stop = stop.text.slice(0, 300);
			}
		},
	},
	{
		id: "clean-stop",
		needs: [],
		async run(run) {
			// A run that started no session must not stop a session or a Studio that someone else started.
			if (!run.facts.up) return { verdict: "INCONCLUSIVE", observed: {}, note: "This run started no session" };

			const down = await run.forge("down");
			const studiosGone = await until(() => (studioProcesses().length === 0 ? true : undefined), 20_000);
			const status = await run.forge("status");

			const observed = {
				downMs: down.ms,
				down: down.ok ? down.data : down.error,
				studioProcesses: studioProcesses().length,
				rojoProcesses: processes("rojo.exe").length,
				placeLock: existsSync(PLACE_LOCK),
				forgeSession: status.ok ? "running" : status.error?.code,
			};

			if (!studiosGone) return fail(observed, "A Roblox Studio process is still running");
			if (observed.rojoProcesses > 0) return fail(observed, "A Rojo process is still running");
			if (observed.placeLock) return fail(observed, "The lock file of the place is still there");
			if (status.ok) return fail(observed, "The rbx-forge session still runs");
			return pass(observed);
		},
	},
	{
		id: "stayed-hidden",
		needs: ["hidden-start"],
		async run(run) {
			// A window that shows after the launch is a window someone may have to click.
			const launchDoneMs = run.facts.launchDoneMs ?? 0;
			const afterLaunch = run.windows.sightings().filter((window) => window.lastSeenMs > launchDoneMs);
			const observed = { samples: run.windows.samples(), launchDoneMs, windowsAfterLaunch: afterLaunch };

			if (run.mode === "setup") return { verdict: "INCONCLUSIVE", observed, note: "A setup run is visible on purpose" };
			return afterLaunch.length === 0
				? pass(observed)
				: fail(observed, `${afterLaunch.length} Studio window(s) showed after the launch`);
		},
	},
	{
		id: "quiet-launch",
		needs: ["hidden-start"],
		async run(run) {
			// The launch itself must not show a window or take the keyboard focus from the person at the computer.
			const launchDoneMs = run.facts.launchDoneMs ?? 0;
			const duringLaunch = run.windows.sightings().filter((window) => window.firstSeenMs <= launchDoneMs);
			const tookFocus = duringLaunch.filter((window) => window.tookFocus).length;
			const observed = { windowsDuringLaunch: duringLaunch, tookFocus };

			if (run.mode === "setup") return { verdict: "INCONCLUSIVE", observed, note: "A setup run is visible on purpose" };
			return duringLaunch.length === 0
				? pass(observed)
				: fail(observed, `${duringLaunch.length} window(s) showed during the launch, and ${tookFocus} took the keyboard focus`);
		},
	},
];

// Runner

async function oneRun(mode: Mode, index: number, stamp: string): Promise<CheckResult[]> {
	const windows = await watchStudioWindows();
	const studio = await connectStudioTools();
	const run: Run = { mode, index, stamp, forge: (...args) => forge(GAME, args), studio, windows, facts: {} };
	const results: CheckResult[] = [];

	try {
		for (const check of checks) {
			const blocker = check.needs.find((id) => results.find((result) => result.id === id)?.verdict !== "PASS");
			const started = Date.now();
			let outcome: Outcome;

			if (blocker) {
				outcome = { verdict: "INCONCLUSIVE", observed: {}, note: `It needs "${blocker}", which did not pass` };
			} else {
				try {
					outcome = await check.run(run);
				} catch (error) {
					outcome = fail({}, error instanceof Error ? error.message : String(error));
				}
			}

			const result = { id: check.id, ms: Date.now() - started, ...outcome };
			results.push(result);
			console.log(`  ${result.verdict.padEnd(12)} ${result.id.padEnd(16)} ${String(result.ms).padStart(6)} ms  ${result.note ?? ""}`);
		}
	} finally {
		rmSync(MARKER_FILE, { force: true });
		await studio.close().catch(() => undefined);
		windows.stop();
	}

	return results;
}

function trialVerdict(runs: CheckResult[][]): Verdict {
	const required = runs.flatMap((results) => results.filter((result) => REQUIRED.includes(result.id)));
	if (required.some((result) => result.verdict === "FAIL")) return "FAIL";
	if (required.some((result) => result.verdict === "INCONCLUSIVE")) return "INCONCLUSIVE";
	return "PASS";
}

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	const mode: Mode = args.includes("setup") ? "setup" : "hidden";
	const runsAt = args.indexOf("--runs");
	const runCount = mode === "setup" ? 1 : runsAt >= 0 ? Number(args[runsAt + 1]) : 3;
	const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);

	mkdirSync(RESULTS, { recursive: true });

	if (mode === "setup") {
		console.log("Installing the robloxstudio-mcp plugin");
		console.log(execFileSync(process.execPath, [serverEntry, "--install-plugin"], { encoding: "utf8" }).trim());
	}

	const toolVersions = versions();
	console.log(`E1 ${mode}, ${runCount} run(s)`, toolVersions);

	const runs: CheckResult[][] = [];
	for (let index = 1; index <= runCount; index++) {
		console.log(`Run ${index}`);
		runs.push(await oneRun(mode, index, stamp));
	}

	const verdict = mode === "setup" ? "INCONCLUSIVE" : trialVerdict(runs);
	const file = join(RESULTS, `E1-${mode}-${stamp}.json`);
	writeFileSync(file, JSON.stringify({ trial: "E1", mode, at: new Date().toISOString(), versions: toolVersions, verdict, runs }, null, "\t"));

	console.log(mode === "setup" ? "Setup run done. It gives no verdict." : `E1 verdict: ${verdict}`);
	console.log(`Result: ${file}`);
	process.exit(verdict === "FAIL" ? 1 : 0);
}

await main();
