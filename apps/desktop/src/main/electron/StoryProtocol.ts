import * as Electron from "electron";
import { readFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { storyTools } from "@hephaistos/contracts";

export function storyResource(url: string) {
  const { protocol, host, pathname } = new URL(url);
  if (protocol !== "story:" || host !== "local") return undefined;
  const root = join(homedir(), storyTools);
  if (pathname === "/host.js") return join(root, "native/web/host.js");
  if (pathname === "/rur-web.js") return join(root, ".cache/native-app/web/rur-web.js");
  const resource =
    /^\/(hephaistos-story-[a-f0-9-]{36}-[a-zA-Z0-9]{6})\/(bundle\.json|(?:rur-web|bundle\.\d+)\.gz\.wasm)$/.exec(
      pathname,
    );
  return resource ? join(tmpdir(), resource[1]!, resource[2]!) : undefined;
}

export function registerStories() {
  Electron.protocol.handle("story", async ({ url }) => {
    const file = storyResource(url);
    if (!file) return new Response(null, { status: 404 });
    const bytes = await readFile(file).catch(() => undefined);
    return new Response(bytes ? new Uint8Array(bytes) : null, {
      status: bytes ? 200 : 404,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Content-Type": file.endsWith(".js")
          ? "text/javascript"
          : file.endsWith(".json")
            ? "application/json"
            : "application/wasm",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  });
}
