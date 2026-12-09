import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const INTERVAL_MS = 250;
const SCRIPT = fileURLToPath(new URL("./windows.ps1", import.meta.url));

interface SampledWindow {
	hwnd: string;
	title: string;
	className: string;
	width: number;
	height: number;
	foreground: boolean;
}

export interface WindowSighting {
	title: string;
	className: string;
	width: number;
	height: number;
	/** Milliseconds after the watch started when the window first showed. */
	firstSeenMs: number;
	/** Milliseconds after the watch started when the window last showed. */
	lastSeenMs: number;
	/** The longest time the window stayed visible without a break. */
	longestVisibleMs: number;
	/** True when the window held keyboard focus in at least one sample. */
	tookFocus: boolean;
}

export interface WindowWatch {
	/** Every Studio window that was visible in at least one sample. */
	sightings(): WindowSighting[];
	/** The number of Studio windows visible in the last sample. */
	visibleNow(): number;
	/** The number of Roblox Studio processes in the last sample. */
	studioProcesses(): number;
	samples(): number;
	/** Milliseconds since the watch started, on the clock that `firstSeenMs` and `lastSeenMs` use. */
	elapsedMs(): number;
	stop(): void;
}

/**
 * Samples the visible top-level windows of every Roblox Studio process, four times per second.
 * A hidden Studio shows no window, so a window that stays visible is a window someone may have to click.
 */
export function watchStudioWindows(): Promise<WindowWatch> {
	return new Promise((resolve, reject) => {
		const started = Date.now();
		const child = spawn(
			"powershell.exe",
			[
				"-NoProfile",
				"-ExecutionPolicy",
				"Bypass",
				"-File",
				SCRIPT,
				"-IntervalMs",
				String(INTERVAL_MS),
				"-ParentPid",
				String(process.pid),
			],
			{ stdio: ["ignore", "pipe", "inherit"], windowsHide: true },
		);

		const seen = new Map<string, WindowSighting & { runMs: number; lastSample: number }>();
		let sampleCount = 0;
		let visible = 0;
		let studioProcesses = 0;

		const watch: WindowWatch = {
			sightings: () =>
				[...seen.values()].map(({ runMs: _runMs, lastSample: _lastSample, ...sighting }) => sighting),
			visibleNow: () => visible,
			studioProcesses: () => studioProcesses,
			samples: () => sampleCount,
			elapsedMs: () => Date.now() - started,
			stop: () => void child.kill(),
		};

		createInterface({ input: child.stdout }).on("line", (line) => {
			let sample: { studioProcesses: number; windows: SampledWindow[] };
			try {
				sample = JSON.parse(line);
			} catch {
				return;
			}

			sampleCount++;
			visible = sample.windows.length;
			studioProcesses = sample.studioProcesses;

			for (const window of sample.windows) {
				const entry = seen.get(window.hwnd) ?? {
					title: window.title,
					className: window.className,
					width: window.width,
					height: window.height,
					firstSeenMs: Date.now() - started,
					lastSeenMs: 0,
					longestVisibleMs: 0,
					tookFocus: false,
					runMs: 0,
					lastSample: -1,
				};

				entry.runMs = entry.lastSample === sampleCount - 1 ? entry.runMs + INTERVAL_MS : INTERVAL_MS;
				entry.lastSample = sampleCount;
				entry.lastSeenMs = Date.now() - started;
				entry.longestVisibleMs = Math.max(entry.longestVisibleMs, entry.runMs);
				entry.tookFocus ||= window.foreground;
				if (window.title) entry.title = window.title;
				seen.set(window.hwnd, entry);
			}

			if (sampleCount === 1) resolve(watch);
		});

		child.on("error", reject);
		child.on("exit", (code) => {
			if (sampleCount === 0) reject(new Error(`The window watcher exited with code ${code} before its first sample`));
		});
	});
}
