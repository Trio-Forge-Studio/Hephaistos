import { expect, it } from "@rbxts/jest-globals";
import { Logger } from "@rbxts/log";
import { HttpService } from "@rbxts/services";
import { logLine } from "./log";

it("writes one decodable JSON line per event", () => {
	const lines: string[] = [];
	const logger = Logger.configure().WriteToCallback((event) => lines.push(logLine(event))).Create();
	logger.Info("Player {Name} joined", "Ada");
	expect(lines.size()).toBe(1);
	expect(lines[0].find("\n")[0]).toBeUndefined();
	expect(lines[0].sub(1, 5)).toBe("@log ");
	expect(typeIs(HttpService.JSONDecode(lines[0].sub(6)), "table")).toBe(true);
});
