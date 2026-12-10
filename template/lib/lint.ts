import { join } from "node:path";
import { filesIn } from "./game.ts";
import { inspect, requireSuccess, run } from "./process.ts";
import { jsonObject } from "./reports.ts";

export const LINT = ["bun", "run", "lint", "-f", "json"] as const;

export function lintReport(stdout: string) {
	const { number_of_files: files, diagnostics: raw } = jsonObject(JSON.parse(stdout));
	if (typeof files !== "number" || !Number.isInteger(files) || files <= 0) {
		throw new Error("Oxlint reported no linted files");
	}
	if (!Array.isArray(raw)) throw new Error("Oxlint returned no diagnostics list");
	const diagnostics = raw.map((entry) => {
		const { code, filename, severity, labels } = jsonObject(entry);
		const line = Array.isArray(labels) && labels.length > 0 ? jsonObject(jsonObject(labels[0]).span).line : undefined;
		if (typeof code !== "string" || typeof filename !== "string" || typeof line !== "number"
			|| (severity !== "error" && severity !== "warning")) {
			throw new Error("Oxlint returned a diagnostic without a rule, filename, line or severity");
		}
		return { code, filename, severity, line };
	});
	return { files, diagnostics };
}

export function lint(folder: string): string {
	return inspect(LINT, run(folder, LINT), (result) => {
		const { files, diagnostics } = lintReport(result.stdout);
		if (diagnostics.length !== 0) throw new Error(`${diagnostics.length} lint diagnostics in ${files} files`);
		const sources = filesIn(join(folder, "src")).filter((file) => /\.tsx?$/.test(file) && !/\.d\.ts$/.test(file)).length;
		if (files < sources) throw new Error(`Oxlint read ${files} files, and src/ holds ${sources} source files`);
		requireSuccess(result);
		return `${files} files, 0 diagnostics`;
	});
}
