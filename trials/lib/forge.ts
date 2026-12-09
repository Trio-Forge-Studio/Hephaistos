import { spawn } from "node:child_process";

export interface ForgeMessage {
	type: string;
	message?: string;
	[key: string]: unknown;
}

export interface ForgeError {
	code: string;
	message: string;
	hint?: string;
	details?: unknown;
}

export interface ForgeResult {
	ok: boolean;
	exitCode: number | null;
	ms: number;
	data: unknown;
	error: ForgeError | null;
	/** The lines forge printed before its result, such as info and warning messages. */
	messages: ForgeMessage[];
}

/** The fields of `forge status --json` that the trials read. */
export interface ForgeStatus {
	services: {
		compiler: { status: string; lastBuild?: { errors: number; startedAt: string; at: string } };
		rojo: { status: string; port?: number };
		studio: { status: string; origin?: string; desktop?: string; pid?: number; place?: string };
	};
}

/**
 * Runs one rbx-forge command in a project and returns its JSON result.
 * It calls forge the way an agent does: `bun x forge <args> --json`.
 */
export function forge(projectDir: string, args: string[], timeoutMs = 330_000): Promise<ForgeResult> {
	return new Promise((resolve) => {
		const started = Date.now();
		const child = spawn("bun", ["x", "forge", ...args, "--json"], {
			cwd: projectDir,
			stdio: ["ignore", "pipe", "pipe"],
			windowsHide: true,
		});

		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk) => (stdout += chunk));
		child.stderr.on("data", (chunk) => (stderr += chunk));

		const timer = setTimeout(() => child.kill(), timeoutMs);

		const finish = (exitCode: number | null, spawnError?: Error) => {
			clearTimeout(timer);
			const messages: ForgeMessage[] = [];
			let result: { ok?: boolean; data?: unknown; error?: ForgeError } | undefined;

			for (const line of stdout.split(/\r?\n/)) {
				if (!line.trim().startsWith("{")) continue;
				try {
					const parsed = JSON.parse(line) as ForgeMessage;
					if (parsed.type === "result") result = parsed as typeof result;
					else messages.push(parsed);
				} catch {
					messages.push({ type: "unparsed", message: line });
				}
			}

			const fallbackError: ForgeError = {
				code: spawnError ? "spawn_failed" : "no_result",
				message: spawnError?.message ?? (stderr.trim() || "forge printed no result line"),
			};

			resolve({
				ok: result?.ok === true,
				exitCode,
				ms: Date.now() - started,
				data: result?.data ?? null,
				error: result ? (result.error ?? null) : fallbackError,
				messages,
			});
		};

		child.on("error", (error) => finish(null, error));
		child.on("close", (code) => finish(code));
	});
}
