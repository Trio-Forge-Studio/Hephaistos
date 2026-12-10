import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { install, installTools, workspace } from "./lib/game.ts";
import { lint } from "./lib/lint.ts";
import { CommandFailure, message, printFailure } from "./lib/process.ts";
import { compile, test } from "./lib/reports.ts";

type StepName = "create" | "install" | "tools" | "compile" | "lint" | "test";
type Step = { name: StepName; needs: readonly StepName[]; run: () => string };
type Result = { name: StepName; status: "ok" | "failed" | "skipped"; ms: number; detail: string; output?: string };

function main(): void {
	const { positionals, values } = parseArgs({
		allowPositionals: true,
		options: { dir: { type: "string" }, keep: { type: "boolean" }, json: { type: "boolean" } },
	});
	if (positionals.length > 1 || (positionals.length === 1 && values.dir !== undefined)) {
		throw new Error("Usage: node check.ts [<game folder>] [--dir <empty folder>] [--keep] [--json]");
	}
	const existing = positionals[0];
	const work = existing === undefined ? workspace(values.dir, values.keep ?? false) : undefined;
	const folder = work?.folder ?? resolve(existing);
	const steps = [
		...(work ? [
			{ name: "create", needs: [], run: () => `copied ${work.create()}` },
			{ name: "install", needs: ["create"], run: () => install(folder) },
			{ name: "tools", needs: ["install"], run: () => installTools(folder) },
		] as const : []),
		{ name: "compile", needs: ["install", "tools"], run: () => compile(folder) },
		{ name: "lint", needs: ["install"], run: () => lint(folder) },
		{ name: "test", needs: ["compile"], run: () => test(folder) },
	] as const satisfies readonly Step[];
	const started = performance.now();
	const results = new Map<StepName, Result>();
	try {
		for (const { name, needs, run } of steps) {
			const blockedBy = needs.find((need) => {
				const result = results.get(need);
				return result && result.status !== "ok";
			});
			const begin = performance.now();
			let result: Result;
			if (blockedBy) {
				result = { name, status: "skipped", ms: 0, detail: `needs ${blockedBy}` };
			} else {
				try {
					const detail = run();
					result = { name, status: "ok", ms: performance.now() - begin, detail };
				} catch (error) {
					result = { name, status: "failed", ms: performance.now() - begin, detail: message(error) };
					if (error instanceof CommandFailure) result.output = error.output;
				}
			}
			results.set(name, result);
			if (!values.json) {
				console.log(`${name} ${result.status} ${result.ms.toFixed(1)} ms (${result.detail})`);
				if (result.output) console.error(result.output);
			}
		}
	} finally {
		work?.dispose();
	}
	const totalMs = performance.now() - started;
	const ok = [...results.values()].every(({ status }) => status === "ok");
	if (values.json) {
		console.log(JSON.stringify({ ok, folder, totalMs, steps: [...results.values()] }));
	} else {
		console.log(`total ${ok ? "ok" : "failed"} ${totalMs.toFixed(1)} ms`);
		if (work && values.keep) console.log(`Kept ${folder}`);
	}
	process.exitCode = ok ? 0 : 1;
}

try {
	main();
} catch (error) {
	printFailure(error);
	process.exitCode = 1;
}
