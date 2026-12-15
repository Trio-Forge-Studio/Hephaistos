import { type Connection, storyUrl } from "@hephaistos/contracts/ipc";
import * as Electron from "electron";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

type StoryResource =
  | { readonly script: string }
  | { readonly bundle: string; readonly file: string };

/** Scripts run from the installed renderer. A bundle's data comes from the server that built it. */
export function storyResource(url: string, root: string): StoryResource | undefined {
  const { protocol, host, pathname } = new URL(url);
  if (protocol !== "story:" || host !== "local") return undefined;
  if (pathname === "/host.js") return { script: join(root, "native/web/host.js") };
  if (pathname === "/rur-web.js") return { script: join(root, "native/web/rur-web.js") };
  const resource =
    /^\/(hephaistos-story-[a-f0-9-]{36}-[a-zA-Z0-9]{6})\/(bundle\.json|(?:rur-web|bundle\.\d+)\.gz\.wasm)$/.exec(
      pathname,
    );
  return resource ? { bundle: resource[1]!, file: resource[2]! } : undefined;
}

let backend: (() => Promise<Connection>) | undefined;
/** Names the server that holds the open bundles. The engine can change while the app runs. */
export function serveStoriesFrom(connection: (() => Promise<Connection>) | undefined) {
  backend = connection;
}

export function registerStories() {
  Electron.protocol.handle("story", async ({ url }) => {
    const resource = storyResource(url, join(__dirname, "rur"));
    if (!resource) return new Response(null, { status: 404 });
    const body =
      "script" in resource
        ? await readFile(resource.script).then(
            (bytes) => new Uint8Array(bytes),
            () => undefined,
          )
        : await backend?.()
            .then((connection) =>
              fetch(storyUrl(connection, resource.bundle, resource.file), {
                headers: { Authorization: "Bearer " + connection.token },
                redirect: "error",
              }),
            )
            .then(
              (response) => (response.ok ? response.body : undefined),
              () => undefined,
            );
    const name = "script" in resource ? resource.script : resource.file;
    return new Response(body ?? null, {
      status: body ? 200 : 404,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Content-Type": name.endsWith(".js")
          ? "text/javascript"
          : name.endsWith(".json")
            ? "application/json"
            : "application/wasm",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  });
}
