import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

export interface ToolReply {
	isError: boolean;
	/** The text parts of the reply, joined. */
	text: string;
	/** The structured value of the reply, when the tool returns one. */
	json: unknown;
	images: { data: Buffer; mimeType: string }[];
}

export interface StudioTools {
	call(tool: string, args?: Record<string, unknown>): Promise<ToolReply>;
	close(): Promise<void>;
}

/** The entry file of the robloxstudio-mcp version fixed in package.json. */
export const serverEntry = fileURLToPath(import.meta.resolve("@chrrxs/robloxstudio-mcp"));

interface ContentPart {
	type: string;
	text?: string;
	data?: string;
	mimeType?: string;
}

/**
 * Starts the robloxstudio-mcp server as a child of this process and connects to it.
 * The server stops when `close` runs or when this process ends, so the trial owns it.
 */
export async function connectStudioTools(): Promise<StudioTools> {
	const transport = new StdioClientTransport({
		command: process.execPath,
		args: [serverEntry],
		stderr: "ignore",
	});
	const client = new Client({ name: "hephaistos-trials", version: "0.0.0" });
	await client.connect(transport);

	return {
		async call(tool, args = {}) {
			const reply = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 180_000 });
			const parts = (reply.content ?? []) as ContentPart[];
			const text = parts
				.filter((part) => part.type === "text")
				.map((part) => part.text ?? "")
				.join("\n");

			let json: unknown = reply.structuredContent ?? null;
			if (json === null) {
				try {
					json = JSON.parse(text);
				} catch {
					json = null;
				}
			}

			return {
				isError: reply.isError === true,
				text,
				json,
				images: parts
					.filter((part) => part.type === "image" && part.data !== undefined)
					.map((part) => ({ data: Buffer.from(part.data ?? "", "base64"), mimeType: part.mimeType ?? "" })),
			};
		},
		async close() {
			await client.close();
		},
	};
}
