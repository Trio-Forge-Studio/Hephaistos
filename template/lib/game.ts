import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, parse, resolve } from "node:path";
import { inspect, requireSuccess, run, type Command } from "./process.ts";

export const TEMPLATE = join(import.meta.dirname, "..");
const GAME = join(TEMPLATE, "game");
const GENERATED = new Set(["node_modules", "out", "include", ".forge", "flamework.build"]);
const INSTALL = ["bun", "install", "--frozen-lockfile"] as const;
const TOOLS = ["rokit", "install"] as const;

function prepareFolder(folder: string): void {
	const entry = lstatSync(folder, { throwIfNoEntry: false });
	if (entry && (!entry.isDirectory() || readdirSync(folder).length > 0)) {
		throw new Error(`Folder exists and is not an empty directory: ${folder}`);
	}
	mkdirSync(folder, { recursive: true });
}

export function copyGame(folder: string, name = basename(folder)): string {
	if (!/^[a-z0-9-]+$/.test(name)) {
		throw new Error("Game name must contain only lowercase letters, digits and hyphens");
	}
	prepareFolder(folder);
	return copyFiles(folder, name);
}

function copyFiles(folder: string, name: string): string {
	cpSync(GAME, folder, {
		recursive: true,
		force: false,
		errorOnExist: true,
		filter: (source) => {
			const entry = basename(source);
			return !GENERATED.has(entry) && !/\.(?:tsbuildinfo|rbxlx?(?:\.lock)?)$/.test(entry);
		},
	});
	for (const file of ["package.json", "default.project.json", "test.project.json"]) {
		const path = join(folder, file);
		const contents = readFileSync(path, "utf8");
		writeFileSync(path, contents.replace('"name": "new-game"', `"name": "${name}"`));
	}
	return name;
}

export function install(folder: string): string {
	return inspect(INSTALL, run(folder, INSTALL), (result) => {
		requireSuccess(result);
		if (!existsSync(join(folder, "node_modules", "rbx-forge", "package.json"))) {
			throw new Error("Install produced no local rbx-forge package");
		}
		return "installed locked dependencies";
	});
}

export function installTools(folder: string): string {
	inspect(TOOLS, run(folder, TOOLS), requireSuccess);
	const pins = [...readFileSync(join(folder, "rokit.toml"), "utf8").matchAll(/^([\w-]+)\s*=\s*"[^"@]+@([^"]+)"/gm)];
	if (pins.length === 0) throw new Error("rokit.toml fixes no tool");
	return pins.map(([, tool = "", version = ""]) => {
		const command: Command = [tool, "--version"];
		return inspect(command, run(folder, command), (result) => {
			requireSuccess(result);
			const printed = result.stdout.trim();
			if (!printed.split(/\s+/).includes(version)) {
				throw new Error(`${tool} printed "${printed}", and rokit.toml fixes ${version}`);
			}
			return printed;
		});
	}).join(", ");
}

export function workspace(dir: string | undefined, keep: boolean) {
	const folder = dir === undefined ? mkdtempSync(join(tmpdir(), "hephaistos-")) : resolve(dir);
	let owned = dir === undefined ? realpathSync(folder) : undefined;
	return {
		folder,
		create() {
			prepareFolder(folder);
			owned = realpathSync(folder);
			return copyFiles(folder, "new-game");
		},
		dispose() {
			if (keep || owned === undefined) return;
			if (owned === parse(owned).root || realpathSync(folder) !== owned) {
				throw new Error(`Work folder changed before cleanup: ${folder}`);
			}
			rmSync(owned, { recursive: true });
		},
	};
}

export function filesIn(folder: string): string[] {
	return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
		const path = join(folder, entry.name);
		if (entry.isDirectory()) return filesIn(path);
		return entry.isFile() ? [path] : [];
	});
}
