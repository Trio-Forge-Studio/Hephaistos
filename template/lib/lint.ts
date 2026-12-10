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
		const { code, filename, severity } = jsonObject(entry);
		if (typeof code !== "string" || typeof filename !== "string" || (severity !== "error" && severity !== "warning")) {
			throw new Error("Oxlint returned a diagnostic without a rule, filename or severity");
		}
		return { code, filename, severity };
	});
	return { files, diagnostics };
}

export function lint(folder: string): string {
	return inspect(LINT, run(folder, LINT), (result) => {
		const { files, diagnostics } = lintReport(result.stdout);
		if (diagnostics.length !== 0) throw new Error(`${diagnostics.length} lint diagnostics in ${files} files`);
		requireSuccess(result);
		return `${files} files, 0 diagnostics`;
	});
}
