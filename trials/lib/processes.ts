import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

export interface ProcessRow {
	pid: number;
	memoryMb: number;
}

/** The running processes with one image name, with their working set. */
export function processes(imageName: string): ProcessRow[] {
	const csv = execFileSync("tasklist", ["/FI", `IMAGENAME eq ${imageName}`, "/FO", "CSV", "/NH"], { encoding: "utf8" });
	return csv
		.split(/\r?\n/)
		.filter((line) => line.startsWith('"'))
		.map((line) => line.slice(1, -1).split('","'))
		.map((cells) => ({ pid: Number(cells[1]), memoryMb: Math.round(Number(cells[4].replace(/\D/g, "")) / 1024) }));
}

export const studioProcesses = () => processes("RobloxStudioBeta.exe");

/** Calls `read` until it returns a value, and gives `undefined` after the timeout. */
export async function until<T>(read: () => Promise<T | undefined> | T | undefined, timeoutMs: number, everyMs = 250): Promise<T | undefined> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const value = await read();
		if (value !== undefined) return value;
		if (Date.now() >= deadline) return undefined;
		await sleep(everyMs);
	}
}
