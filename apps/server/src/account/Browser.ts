import { execFile } from "node:child_process";
import process from "node:process";
import { promisify } from "node:util";

/** Opens an HTTPS or loopback page in the default browser. False when it did not try. */
export async function openUrl(value: string) {
  const url = URL.parse(value);
  const allowed =
    url?.protocol === "https:" || (url?.protocol === "http:" && url.hostname === "127.0.0.1");
  // Headless and smoke runs must not take over the user's desktop.
  if (!url || !allowed || process.env.ROFOUNDRY_HEADLESS || process.env.ROFOUNDRY_SMOKE_DIR)
    return false;
  const [command, args] =
    process.platform === "win32"
      ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url.href]]
      : [process.platform === "darwin" ? "open" : "xdg-open", [url.href]];
  await promisify(execFile)(command, args, { windowsHide: true, timeout: 10_000 });
  return true;
}
