export function greeting(side: "server" | "client"): string {
	return `Hephaistos game: ${side} started`;
}
