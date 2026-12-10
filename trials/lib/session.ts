import { writeFileSync } from "node:fs";
import { forge, type ForgeResult, type ForgeStatus } from "./forge.ts";
import { countColours } from "./png.ts";
import { processes, studioProcesses, until } from "./processes.ts";
import { connectStudioTools, type ToolReply } from "./studio.ts";

export interface EvalOptions {
	/** A Luau condition that the tool polls until it is truthy. It must not yield. */
	waitUntil?: string;
	timeoutS?: number;
}

export interface LogEntry {
	message: string;
	/** Seconds since the Unix epoch. */
	ts: number;
	/** OUT, INFO, WARN or ERR. */
	level: string;
}

export interface Frame {
	file: string;
	width: number;
	height: number;
	distinct: number;
}

export interface GameSession {
	/** True when this call started the rbx-forge session. `close` then stops it. */
	readonly started: boolean;
	/** The time from the start of `openSession` to a synced Studio with its tools connected. */
	readonly openMs: number;
	/** The id that robloxstudio-mcp gives to the Studio of this session. */
	readonly instanceId: string | undefined;
	forge(...args: string[]): Promise<ForgeResult>;
	tool(name: string, args?: Record<string, unknown>): Promise<ToolReply>;
	startPlaytest(): Promise<void>;
	stopPlaytest(): Promise<void>;
	/** Runs Luau in the server of the playtest and returns what it returns. */
	server(code: string, options?: EvalOptions): Promise<unknown>;
	/** Runs Luau in the client of the playtest and returns what it returns. */
	client(code: string, options?: EvalOptions): Promise<unknown>;
	/** The log of the edit session and of every playtest since Studio started, oldest first. */
	logs(filter?: string): Promise<LogEntry[]>;
	screenshot(file: string): Promise<Frame>;
	studioMemoryMb(): number[];
	close(keep?: boolean): Promise<void>;
}

/** A frame with fewer colours than this is blank. */
const MIN_COLOURS = 16;

const installerRuns = () => processes("RobloxStudioInstaller.exe").length > 0;

/**
 * Starts a hidden Studio for the game.
 * Studio may update itself at start. The process that forge launched then exits,
 * and the installer reopens a visible Studio with no Rojo server. This closes it and starts again.
 * The update path follows what trial E1 saw. No run has exercised it yet.
 */
async function startStudio(run: (...args: string[]) => Promise<ForgeResult>): Promise<ForgeResult> {
	const up = await run("up", "--studio", "--desktop", "hidden");
	if (up.ok) return up;

	const updating = await until(() => (installerRuns() ? true : undefined), 10_000, 500);
	if (!updating) return up;

	console.log("Roblox Studio updates itself. Waiting for the installer, then starting again.");
	await until(() => (installerRuns() ? undefined : true), 600_000, 1_000);
	await until(() => (studioProcesses().length > 0 ? true : undefined), 60_000, 1_000);
	await run("stop");
	await until(() => (studioProcesses().length === 0 ? true : undefined), 30_000, 500);
	await run("down");
	return run("up", "--studio", "--desktop", "hidden");
}

function valueOf(reply: ToolReply, what: string): unknown {
	if (reply.isError) throw new Error(`${what} failed: ${reply.text.slice(0, 2_000)}`);
	return reply.json ?? reply.text;
}

/**
 * Gives a hidden Studio that holds a fresh build of the game, with the Studio tools connected.
 * It joins the rbx-forge session of the game when one runs, and starts one when none does.
 */
export async function openSession(gameDir: string): Promise<GameSession> {
	const begun = Date.now();
	const run = (...args: string[]) => forge(gameDir, args);

	const before = await run("status");
	const studioOpen = (before.data as ForgeStatus | null)?.services.studio.status === "open";
	const started = !(before.ok && studioOpen);

	if (started) {
		const up = await startStudio(run);
		if (!up.ok) throw new Error(`forge up --studio failed: ${JSON.stringify(up.error)}`);
	}

	const build = await run("status", "--wait");
	const compiler = (build.data as ForgeStatus | null)?.services.compiler;
	if (!build.ok || compiler?.lastBuild?.errors !== 0) {
		if (started) await run("down");
		throw new Error(`The build has errors. Run \`bun x forge compile\` in the game folder. ${JSON.stringify(compiler ?? build.error)}`);
	}

	const tools = await connectStudioTools();
	const rows = await until(async () => {
		const reply = await tools.call("get_connected_instances");
		const instances = (reply.json as { instances?: Record<string, unknown>[] } | null)?.instances ?? [];
		return instances.length > 0 ? instances : undefined;
	}, 90_000, 1_000);

	if (!rows) {
		await tools.close();
		if (started) await run("down");
		throw new Error("No Studio registered with the robloxstudio-mcp server in 90 s");
	}

	const first = rows[0];
	const instanceId = [first.id, first.instance_id, first.instanceId].find((value) => typeof value === "string") as string | undefined;
	const target = instanceId ? { instance_id: instanceId } : {};
	const tool = (name: string, args: Record<string, unknown> = {}) => tools.call(name, { ...target, ...args });

	const evaluate = async (peer: "server" | "client", code: string, options: EvalOptions = {}) => {
		const reply = await tool(`eval_${peer}_runtime`, {
			code,
			...(options.waitUntil ? { wait_until: options.waitUntil } : {}),
			...(options.timeoutS ? { timeout_s: options.timeoutS } : {}),
		});
		return valueOf(reply, `The ${peer} code`);
	};

	return {
		started,
		openMs: Date.now() - begun,
		instanceId,
		forge: run,
		tool,
		async startPlaytest() {
			valueOf(await tool("solo_playtest", { action: "start", mode: "play" }), "The playtest start");
		},
		async stopPlaytest() {
			valueOf(await tool("solo_playtest", { action: "stop" }), "The playtest stop");
		},
		server: (code, options) => evaluate("server", code, options),
		client: (code, options) => evaluate("client", code, options),
		async logs(filter) {
			const reply = await tool("get_runtime_logs", filter ? { filter } : {});
			return (valueOf(reply, "The log read") as { entries?: LogEntry[] }).entries ?? [];
		},
		async screenshot(file) {
			const reply = await tool("capture_screenshot", { format: "png" });
			const image = reply.images[0];
			if (reply.isError || !image) throw new Error(`The screenshot tool returned no image: ${reply.text.slice(0, 600)}`);
			writeFileSync(file, image.data);
			const frame = { file, ...countColours(image.data) };
			if (frame.distinct < MIN_COLOURS) throw new Error(`The frame ${file} has ${frame.distinct} colours, so it is blank`);
			return frame;
		},
		studioMemoryMb: () => studioProcesses().map((row) => row.memoryMb),
		async close(keep = false) {
			await tools.close().catch(() => undefined);
			if (!started || keep) return;
			const down = await run("down");
			const closed = await until(() => (studioProcesses().length === 0 ? true : undefined), 30_000, 500);
			if (!closed) throw new Error(`Roblox Studio still runs 30 s after forge down: ${JSON.stringify(down.error ?? down.data)}`);
		},
	};
}
