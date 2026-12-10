import { cpSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { basename, join, relative } from "node:path";
import { parseArgs } from "node:util";
import { filesIn, install, TEMPLATE, workspace } from "./lib/game.ts";
import { LINT, lintReport } from "./lib/lint.ts";
import { inspect, printFailure, requireSuccess, run, type Command } from "./lib/process.ts";
import { jsonObject } from "./lib/reports.ts";

const NEST_SOURCE = join(TEMPLATE, "../games/nest-raid/src");
const NO_PLUGIN = ".oxlintrc.no-plugin.json";
const OXLINT = [process.execPath, "node_modules/oxlint/bin/oxlint"] as const;
const subjects = [
	{ name: "new-game" },
	{ name: "nest-raid", copies: 0 },
	{ name: "nest-raid-x10", copies: 10 },
	{ name: "nest-raid-x40", copies: 40 },
] as const;
type Subject = (typeof subjects)[number];

const variants = [
	{ name: "script", command: LINT, lints: true },
	{ name: "direct", command: [...OXLINT, "-f", "json"], lints: true },
	{ name: "no-plugin", command: [...OXLINT, "-f", "json", "-c", NO_PLUGIN], lints: true },
	{ name: "node-start", command: [process.execPath, "-e", ""], lints: false },
	{ name: "bun-start", command: ["bun", "--version"], lints: false },
] as const;
type Variant = (typeof variants)[number];
type Findings = { files: number; diagnostics: number; byRule: Record<string, number> };
type Sample = { ms: number; exitCode: number; findings?: Findings };
type Series = { variant: Variant; first: Sample; runs: Sample[] };

function commandText(folder: string, command: Command): string {
	return inspect(command, run(folder, command), (result) => {
		requireSuccess(result);
		return result.stdout.trim();
	});
}

function studioRunning(folder: string): boolean {
	if (process.platform === "win32") {
		return /^"RobloxStudioBeta\.exe",/im.test(commandText(folder, [
			"tasklist", "/FI", "IMAGENAME eq RobloxStudioBeta.exe", "/FO", "CSV", "/NH",
		]));
	}
	return commandText(folder, ["ps", "-A", "-o", "comm="]).split("\n")
		.some((path) => /^RobloxStudio(?:Beta)?$/.test(basename(path.trim())));
}

function withoutPlugin(rules: unknown) {
	return Object.fromEntries(Object.entries(jsonObject(rules)).filter(([name]) => !name.startsWith("hephaistos/")));
}

function configureNoPlugin(folder: string): void {
	const config = jsonObject(JSON.parse(readFileSync(join(folder, ".oxlintrc.json"), "utf8")));
	delete config.jsPlugins;
	config.rules = withoutPlugin(config.rules);
	if (!Array.isArray(config.overrides)) throw new Error("Missing Oxlint overrides");
	config.overrides = config.overrides.map((entry) => {
		const override = jsonObject(entry);
		return { ...override, rules: withoutPlugin(override.rules) };
	});
	writeFileSync(join(folder, NO_PLUGIN), JSON.stringify(config, null, "\t"));
}

function prepareSource(folder: string, subject: Subject) {
	const src = join(folder, "src");
	if ("copies" in subject) {
		if (realpathSync(src) !== join(realpathSync(folder), "src")) throw new Error("Work source folder changed before replacement");
		rmSync(src, { recursive: true });
		cpSync(NEST_SOURCE, src, { recursive: true });
		for (let copy = 1; copy <= subject.copies; copy++) {
			cpSync(NEST_SOURCE, join(src, "shared", "bulk", `c${copy}`), { recursive: true });
		}
	}
	const sourceFiles = filesIn(src).filter((file) => /\.tsx?$/.test(file));
	const lines = sourceFiles.reduce((sum, file) => {
		const text = readFileSync(file, "utf8");
		return sum + (text.match(/\n/g)?.length ?? 0) + Number(text.length > 0 && !text.endsWith("\n"));
	}, 0);
	return { files: sourceFiles.length, lines };
}

function sample(folder: string, subject: Subject, variant: Variant): Sample {
	const { command } = variant;
	try {
		return inspect(command, run(folder, command), (result) => {
			if (!variant.lints) {
				requireSuccess(result);
				return { ms: result.ms, exitCode: 0 };
			}
			const { files, diagnostics } = lintReport(result.stdout);
			const expectedExit = diagnostics.some(({ severity }) => severity === "error") ? 1 : 0;
			if (result.status !== expectedExit) throw new Error(`Oxlint exited ${result.status}, expected ${expectedExit}`);
			if (subject.name === "new-game" && diagnostics.length > 0) throw new Error("The new game has lint diagnostics");

			const counts = new Map<string, number>();
			for (const { code } of diagnostics) counts.set(code, (counts.get(code) ?? 0) + 1);
			const byRule = Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b)));
			return { ms: result.ms, exitCode: expectedExit, findings: { files, diagnostics: diagnostics.length, byRule } };
		});
	} catch (error) {
		console.error(`${subject.name} ${variant.name} failed`);
		throw error;
	}
}

function spread(runs: readonly Sample[]) {
	const sorted = runs.map(({ ms }) => ms).sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	const median = sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
	return { median, min: sorted[0], max: sorted[sorted.length - 1] };
}

function measure(folder: string, subject: Subject, rounds: number) {
	const source = prepareSource(folder, subject);
	const series: Series[] = variants.map((variant) => ({ variant, first: sample(folder, subject, variant), runs: [] }));
	const lintedFiles = series[0].first.findings?.files;
	for (const { variant, first } of series) {
		if (first.findings && first.findings.files !== lintedFiles) {
			throw new Error(`${subject.name} ${variant.name} reported ${first.findings.files} files, expected ${lintedFiles}`);
		}
	}
	for (let round = 0; round < rounds; round++) {
		const offset = round % series.length;
		for (const { variant, first, runs } of [...series.slice(offset), ...series.slice(0, offset)]) {
			const result = sample(folder, subject, variant);
			if (JSON.stringify(result.findings) !== JSON.stringify(first.findings)) {
				throw new Error(`${subject.name} ${variant.name} run ${round + 1} changed its lint report from ${JSON.stringify(first.findings)} to ${JSON.stringify(result.findings)}`);
			}
			runs.push(result);
		}
	}
	return {
		subject: subject.name,
		source,
		variants: series.map(({ variant, first, runs }) => ({ variant: variant.name, first, runs, ...spread(runs) })),
	};
}

function main(): void {
	const { values } = parseArgs({ options: {
		runs: { type: "string", default: "10" }, dir: { type: "string" }, keep: { type: "boolean" },
	} });
	const rounds = Number(values.runs);
	if (!Number.isSafeInteger(rounds) || rounds < 1) throw new Error("--runs must be a positive integer");
	const work = workspace(values.dir, values.keep ?? false);
	const { folder } = work;
	const at = new Date().toISOString();
	const processors = cpus();
	const machine = { cpu: processors[0]?.model.trim(), logicalCores: processors.length };

	let report;
	try {
		const startedWithStudio = studioRunning(TEMPLATE);
		work.create();
		install(folder);
		configureNoPlugin(folder);
		const versions = {
			node: process.version,
			bun: commandText(folder, ["bun", "--version"]),
			oxlint: commandText(folder, [...OXLINT, "--version"]),
		};
		const measurements = subjects.map((subject) => measure(folder, subject, rounds));
		const studio = { start: startedWithStudio, end: studioRunning(folder) };
		report = { at, rounds, folder, machine, versions, studio, subjects: measurements };
	} finally {
		work.dispose();
		if (values.keep) console.log(`Kept ${folder}`);
	}

	const ms = (value: number) => value.toFixed(1);
	console.table(report.subjects.flatMap(({ subject, source, variants }) => variants.map((run) => ({
		subject,
		files: run.first.findings?.files ?? "—",
		lines: run.first.findings ? source.lines : "—",
		findings: run.first.findings?.diagnostics ?? "—",
		variant: run.variant,
		"first ms": ms(run.first.ms),
		"median ms": ms(run.median),
		"min ms": ms(run.min),
		"max ms": ms(run.max),
	}))));
	const results = join(TEMPLATE, "results");
	mkdirSync(results, { recursive: true });
	const path = join(results, `lint-cost-${at.replace(/[:.]/g, "-")}.json`);
	writeFileSync(path, JSON.stringify(report, null, "\t") + "\n");
	console.log(`Result: ${relative(TEMPLATE, path)}`);
}

try {
	main();
} catch (error) {
	printFailure(error);
	process.exitCode = 1;
}
