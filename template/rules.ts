import { constants, copyFileSync, unlinkSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { install, installTools, TEMPLATE, workspace } from "./lib/game.ts";
import { LINT, lint, lintReport } from "./lib/lint.ts";
import { inspect, output, printFailure, run } from "./lib/process.ts";
import { COMPILE, compile, compileReport, jsonObject } from "./lib/reports.ts";

type Fixture = {
	file: string;
	target: string;
	tool: "lint" | "compile";
	expected: string;
	count: number;
};

const fixtures = [
	{ file: "raw-text.tsx", target: "src/client/raw-text.tsx", tool: "lint", expected: "hephaistos(no-raw-text)", count: 5 },
	{ file: "jest-imports.ts", target: "src/shared/jest-imports.ts", tool: "lint", expected: "eslint(no-restricted-imports)", count: 5 },
	{
		file: "client-imports-server.ts", target: "src/client/client-imports-server.ts", tool: "compile",
		expected: "Cannot import a server file from a shared or client location!", count: 1,
	},
	{
		file: "shared-imports-server.ts", target: "src/shared/shared-imports-server.ts", tool: "compile",
		expected: "Cannot import a server file from a shared or client location!", count: 1,
	},
	{
		file: "server-imports-client.ts", target: "src/server/server-imports-client.ts", tool: "compile",
		expected: "Attempted to import a file inside of an isolated container from outside!", count: 1,
	},
	{
		file: "shared-imports-client.ts", target: "src/shared/shared-imports-client.ts", tool: "compile",
		expected: "Attempted to import a file inside of an isolated container from outside!", count: 1,
	},
] as const satisfies readonly Fixture[];

function place(folder: string, fixture: Fixture): string {
	const target = join(folder, fixture.target);
	copyFileSync(join(TEMPLATE, "fixtures", fixture.file), target, constants.COPYFILE_EXCL);
	return target;
}

function sameFile(folder: string, path: string, expected: string): boolean {
	return relative(folder, resolve(folder, path)).replaceAll("\\", "/") === expected;
}

function proveLint(folder: string, group: readonly Fixture[]): boolean {
	const placed: string[] = [];
	try {
		for (const fixture of group) placed.push(place(folder, fixture));
		const result = run(folder, LINT);
		const { diagnostics } = inspect(LINT, result, ({ stdout }) => lintReport(stdout));
		const expectedTotal = group.reduce((sum, { count }) => sum + count, 0);
		const totalsMatch = result.status === 1 && diagnostics.length === expectedTotal;
		const outcomes = group.map(({ file, target, expected, count }) => {
			const actual = diagnostics.filter(({ code, filename, severity }) =>
				code === expected && severity === "error" && sameFile(folder, filename, target)).length;
			return { file, expected, count, actual, pass: totalsMatch && actual === count };
		});
		for (const { file, expected, count, actual, pass } of outcomes) {
			console.log(`${pass ? "PASS" : "FAIL"} ${file} (${actual}/${count} ${expected})`);
		}
		const pass = outcomes.every((outcome) => outcome.pass);
		if (!pass) {
			console.error(`Expected exit 1 and exactly ${expectedTotal} fixture diagnostics, got exit ${result.status} and ${diagnostics.length}`);
			console.error(output(result));
		}
		return pass;
	} catch (error) {
		for (const { file } of group) console.log(`FAIL ${file}`);
		printFailure(error);
		return false;
	} finally {
		for (const target of placed) unlinkSync(target);
	}
}

function proveCompile(folder: string, fixture: Fixture): void {
	const target = place(folder, fixture);
	try {
		inspect(COMPILE, run(folder, COMPILE), (result) => {
			const report = compileReport(result.stdout);
			const error = jsonObject(report.error);
			const details = jsonObject(error.details);
			const diagnostics = details.diagnostics;
			if (!Array.isArray(diagnostics)) throw new Error("Forge returned no compile diagnostics");
			const matches = diagnostics.map(jsonObject).filter(({ file, message, severity }) =>
				severity === "error" && typeof file === "string" && sameFile(folder, file, fixture.target)
				&& typeof message === "string" && message.includes(fixture.expected)).length;
			if (result.status !== 1 || report.ok !== false || error.code !== "compile_failed"
				|| diagnostics.length !== fixture.count || matches !== fixture.count) {
				throw new Error(`Expected ${fixture.count} matching error(s), got ${matches} of ${diagnostics.length}`);
			}
			console.log(`PASS ${fixture.file} (${matches}/${fixture.count} expected compile errors)`);
		});
	} finally {
		unlinkSync(target);
	}
}

function main(): void {
	const { values } = parseArgs({ options: { dir: { type: "string" }, keep: { type: "boolean" } } });
	const work = workspace(values.dir, values.keep ?? false);
	const { folder } = work;
	try {
		work.create();
		install(folder);
		installTools(folder);
		console.log(`PASS baseline (${compile(folder)}; ${lint(folder)})`);

		let ok = proveLint(folder, fixtures.filter(({ tool }) => tool === "lint"));
		for (const fixture of fixtures.filter(({ tool }) => tool === "compile")) {
			try {
				proveCompile(folder, fixture);
			} catch (error) {
				ok = false;
				console.log(`FAIL ${fixture.file}`);
				printFailure(error);
			}
		}
		console.log(`Rules ${ok ? "PASS" : "FAIL"}`);
		process.exitCode = ok ? 0 : 1;
	} finally {
		work.dispose();
		if (values.keep) console.log(`Kept ${folder}`);
	}
}

try {
	main();
} catch (error) {
	printFailure(error);
	process.exitCode = 1;
}
