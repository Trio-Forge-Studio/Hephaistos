import { execFileSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./working-set.ps1", import.meta.url));

export interface MappedFile {
	/** The folder and the name of the file. */
	file: string;
	residentMb: number;
	committedMb: number;
}

/** Where the resident pages of a process come from. */
export interface WorkingSetSplit {
	pid: number;
	residentMb: { private: number; image: number; mapped: number };
	/** The mapped files that hold the most resident memory, largest first. */
	mappedFiles: MappedFile[];
}

/**
 * Splits the working set of a process into private memory, images and mapped files.
 * A mapped file can hold gigabytes that the process never allocated. The NVIDIA shader cache did on 11 December 2026.
 */
export function workingSetSplit(pid: number): WorkingSetSplit {
	const text = execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", SCRIPT, "-ProcessId", String(pid)], {
		encoding: "utf8",
		windowsHide: true,
	});
	return JSON.parse(text) as WorkingSetSplit;
}

/** The size of the DirectX shader cache of the NVIDIA driver, which the driver maps into each Studio. */
export function nvidiaShaderCacheMb(): number | undefined {
	const folder = join(process.env.LOCALAPPDATA ?? "", "NVIDIA", "DXCache");
	try {
		const bytes = readdirSync(folder).reduce((sum, name) => sum + statSync(join(folder, name)).size, 0);
		return Math.round(bytes / 1024 / 1024);
	} catch {
		return undefined;
	}
}
