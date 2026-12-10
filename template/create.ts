import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { copyGame, install, installTools } from "./lib/game.ts";
import { printFailure } from "./lib/process.ts";

let step = "create";
try {
	const { positionals, values } = parseArgs({
		allowPositionals: true,
		options: { name: { type: "string" }, "no-install": { type: "boolean" } },
	});
	if (positionals.length !== 1) throw new Error("Usage: node create.ts <folder> [--name <name>] [--no-install]");
	const folder = resolve(positionals[0]);
	const name = copyGame(folder, values.name);
	if (!values["no-install"]) {
		step = "install";
		install(folder);
		step = "tools";
		installTools(folder);
	}
	console.log(`Created ${name} in ${folder}`);
} catch (error) {
	console.error(`${step} failed`);
	printFailure(error);
	process.exitCode = 1;
}
