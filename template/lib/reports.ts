import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { filesIn } from "./game.ts";
import { inspect, requireSuccess, run } from "./process.ts";

export const COMPILE = ["bun", "run", "compile"] as const;
const TEST = ["bun", "run", "test"] as const;

export function jsonObject(value: unknown): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new Error("Expected a JSON object");
	}
	return value as Record<string, unknown>;
}

export function compileReport(stdout: string) {
	const lines = stdout.trim().split(/\r?\n/);
	for (const line of lines.reverse()) {
		if (!line.trimStart().startsWith("{")) continue;
		const report = jsonObject(JSON.parse(line));
		if (report.type !== "result" || report.command !== "compile") break;
		return report;
	}
	throw new Error("Missing the final forge compile result");
}

export function compile(folder: string): string {
	return inspect(COMPILE, run(folder, COMPILE), (result) => {
		requireSuccess(result);
		const report = compileReport(result.stdout);
		if (report.ok !== true || jsonObject(report.data).errors !== 0) {
			throw new Error("Forge did not report a successful compile with zero errors");
		}
		const out = join(folder, "out");
		const files = existsSync(out) ? filesIn(out).filter((file) => file.endsWith(".luau")).length : 0;
		const sources = filesIn(join(folder, "src")).filter((file) => /\.tsx?$/.test(file) && !/\.d\.ts$/.test(file)).length;
		if (files === 0 || files < sources) {
			throw new Error(`Compile produced ${files} Luau files for ${sources} source files`);
		}
		return `${files} Luau files, 0 errors`;
	});
}

export function test(folder: string): string {
	return inspect(TEST, run(folder, TEST), (result) => {
		const ree = jsonObject(JSON.parse(result.stdout));
		if (!Array.isArray(ree.output)) throw new Error("ree returned no output");
		const reportLine = ree.output.map((entry) => jsonObject(entry).message)
			.find((entry): entry is string => typeof entry === "string" && entry.startsWith("@jest "));
		if (reportLine === undefined) throw new Error("ree returned no @jest report");

		const { success, numTotalTests, numPassedTests, numFailedTests, testResults } = jsonObject(JSON.parse(reportLine.slice(6)));
		const specs = filesIn(join(folder, "src")).filter((file) => /\.spec\.tsx?$/.test(file))
			.map((file) => basename(file).replace(/\.tsx?$/, "")).sort();
		const suites = (Array.isArray(testResults) ? testResults : [])
			.map((suite) => String(jsonObject(suite).testFilePath).split(/[\\/]/).pop() ?? "").sort();
		const detail = `${numPassedTests} of ${numTotalTests} tests in ${suites.length} spec files`;
		if (success !== true || numFailedTests !== 0 || typeof numTotalTests !== "number"
			|| !Number.isInteger(numTotalTests) || numTotalTests < 1 || numPassedTests !== numTotalTests) {
			throw new Error(detail);
		}
		if (suites.length === 0 || suites.join("\n") !== specs.join("\n")) {
			throw new Error(`${detail}, expected the spec files ${specs.join(", ")} and got ${suites.join(", ")}`);
		}
		if (ree.status !== "ok" || ree.errors !== 0) throw new Error(`ree returned ${ree.status} with ${ree.errors} errors`);
		requireSuccess(result);
		return detail;
	});
}
