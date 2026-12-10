import { spawnSync } from "node:child_process";

export type Command = readonly [program: string, ...args: string[]];

export function run(folder: string, [program, ...args]: Command) {
	const started = performance.now();
	const child = spawnSync(program, args, {
		cwd: folder,
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
		windowsHide: true,
	});
	return { ...child, ms: performance.now() - started };
}

export type Run = ReturnType<typeof run>;

export function output(run: Run): string {
	return [run.stdout, run.stderr].filter(Boolean).join("\n").trim();
}

export function message(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export class CommandFailure extends Error {
	readonly output: string;

	constructor(reason: string, output: string) {
		super(reason);
		this.output = output;
	}
}

export function inspect<T>(command: Command, result: Run, read: (result: Run) => T): T {
	try {
		if (result.error) throw result.error;
		if (result.signal) throw new Error(`Terminated by ${result.signal}`);
		return read(result);
	} catch (error) {
		throw new CommandFailure(`${command.join(" ")}: ${message(error)}`, output(result));
	}
}

export function requireSuccess(result: Run): void {
	if (result.status !== 0) throw new Error(`Exited with code ${result.status}`);
}

export function printFailure(error: unknown): void {
	console.error(message(error));
	if (error instanceof CommandFailure && error.output) console.error(error.output);
}
