import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import * as Schema from "effect/Schema";

export class WslError extends Schema.TaggedError<WslError>()("WslError", {
  message: Schema.String,
}) {}

export const wslExecutable = () =>
  join(process.env.SystemRoot ?? "C:\\Windows", "System32", "wsl.exe");
export const profileId = (home: string) =>
  createHash("sha256").update(home.toLowerCase()).digest("hex").slice(0, 24);

/** The story renderer of the Windows install. Linux keeps one copy for each archive digest. */
const renderer = "apps/desktop/dist-electron/rur";
const rendererHome = (digest: string) => "rur-0.20.0-" + digest;

export const runtimeHome = "runtime-24.23.0-0.177.1-0.3.341-0.6.0-3.5.0";
export const setup = `set -eu
umask 077
fail() { echo "Rofoundry: $1" >&2; exit 1; }
[ "$(id -u)" != 0 ] || fail "Set a non-root default user in your WSL distribution first."
[ "$(uname -m)" = x86_64 ] || fail "Rofoundry needs an x86-64 Linux distribution."
for tool in git curl tar xz unzip sha256sum openssl; do
  command -v "$tool" >/dev/null || fail "Install git, curl, ca-certificates, tar, xz-utils, unzip and openssl in the distribution."
done
root="$HOME/.local/share/rofoundry"
profile="$root/profiles/$2"
mkdir -p "$profile" "$HOME/Rofoundry"
cd "$root"
case "$(stat -f -c %T .)" in 9p|drvfs|ntfs*) fail "Use a Linux home directory for WSL projects.";; esac
exec 9<"$root"
flock -s 9 2>/dev/null || :
tools="$root/${runtimeHome}"
stage=$(mktemp -d "$root/install.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
download() {
  curl -fsSL --retry 2 --max-time 180 "$1" -o "$stage/archive" || fail "Download failed. Check your Linux network and certificates."
}
package() {
  download "https://registry.npmjs.org/$1/-/$2.tgz"
  [ "$(openssl dgst -sha512 -binary "$stage/archive" | openssl base64 -A)" = "$3" ] || fail "Provider archive checksum mismatch."
  mkdir -p "$stage/tools/node_modules/$1"
  tar xzf "$stage/archive" --strip-components=1 -C "$stage/tools/node_modules/$1"
}
if [ ! -d "$tools" ]; then
  mkdir "$stage/tools"
  download https://nodejs.org/dist/v24.23.0/node-v24.23.0-linux-x64.tar.xz
  echo "2fc22187ff0f84142061112bb34fa8e1f5161172f0735b8aa98ba45917fa2369  $stage/archive" | sha256sum -c --status || fail "Node archive checksum mismatch."
  tar xf "$stage/archive" --strip-components=2 -C "$stage/tools" node-v24.23.0-linux-x64/bin/node
  package @anthropic-ai/claude-agent-sdk claude-agent-sdk-0.3.341 '9GtZkaI4F8a9l9PwbpVuVge9APCz60EfLYSHCeVH8QaBq9WYtvPlLRasBFqTrD7MetGCnQQgf0uuHCaFA0n4nA=='
  package @anthropic-ai/claude-agent-sdk-linux-x64 claude-agent-sdk-linux-x64-0.3.341 '7gEHGizE/TRsx8PBGa3IPx0ix+ClA57l/dBkz1SPRvJHsvTZE5ShvmGuyro2uHxgjh3nNZn2/BK4Y+LvwaOdfA=='
  package @openai/codex codex-0.177.1-linux-x64 'Mc+UOWLJuphmX1b19+VbfEF1nGslYIhrI5Rpn69LRFDmadZiC3GyfcV76y7VbT/7mh8/Kvkz9RRvtkceho5VGQ=='
  package transcribe-cpp transcribe-cpp-0.6.0 'tWm0W3i+Z6momq8xEV303TdD2tUCfg7OCeZBZ/C3X/8YmQVE7ncjYkwFtYNAuigrT7/uOQQp7NP5A76VKZn0HQ=='
  package @transcribe-cpp/linux-x64-cpu-vulkan linux-x64-cpu-vulkan-0.6.0 'e263U+LEvahKQS907B+/gKymIQf0Znl8VzkD2VpJlkzYCj1W6dIkzr7qZcoy/EmKgmEg2g0xqapTZ0OrudIbUA=='
  package koffi koffi-3.5.0 '1csUJlk/M0evwpzrppEldrjExoNW+MHDOIfiunvNaWNL6bi9TlQxE/eUjKDSfKrW8Wy3QHjILd+1hYLh1dM5Lw=='
  package @koromix/koffi-linux-x64 koffi-linux-x64-3.5.0 'X7PbJvrqh9M6Z+lQsZB9Mr9YbOYlHVoUUdrS1wfXhAvXB3NYzPcqpoMHZMbdAbjoB8poW6/xCkZcOiPgjFEtNg=='
  mv -T "$stage/tools" "$tools" || [ -d "$tools" ]
fi
[ "$("$tools/node" --version)" = v24.23.0 ] || fail "Unexpected Linux Node version."
app="$profile/app"
mkdir "$stage/app"
cat > "$stage/bundle"
echo "$1  $stage/bundle" | sha256sum -c --status || fail "Could not transfer the server to Linux."
tar -xzf "$stage/bundle" -C "$stage/app"
ln -s "$tools/node_modules" "$stage/app/node_modules"
if [ -n "$3" ]; then
  rur="$root/${rendererHome("$3")}"
  sent="$stage/app/${renderer}"
  if [ ! -d "$rur" ]; then
    [ -d "$sent" ] || fail "Could not transfer the story renderer to Linux."
    download https://github.com/Anime-Vanguards/r-interface/releases/download/v0.20.0/rur-native-0.20.0-linux-x86_64.zip
    echo "3d442b477845d09e71173eb4563bf5100f2f85dd90a7eec46b7c9344303e1d75  $stage/archive" | sha256sum -c --status || fail "Story renderer archive checksum mismatch."
    unzip -q -o "$stage/archive" rur-native -d "$sent"
    [ "$("$sent/rur-native" --version)" = "rur-native 0.20.0" ] || fail "The story renderer did not start. Install libudev1 in the distribution."
    mv -T "$sent" "$rur" || [ -d "$rur" ]
  fi
  rm -rf -- "$sent"
  mkdir -p "$(dirname "$sent")"
  ln -s "$rur" "$sent"
fi
if [ -d "$app" ]; then mv "$app" "$stage/previous"; fi
mv "$stage/app" "$app"
nl='
'
prune() {
  flock -xn 9 || return
  find "$root" -maxdepth 1 -type d -name 'install.*' -mmin +1440 -exec rm -rf -- {} +
  links=$(for link in "$root"/install.*/app/node_modules "$root"/install.*/app/${renderer} "$root"/profiles/*/app/node_modules "$root"/profiles/*/app/${renderer}; do
    [ ! -L "$link" ] || readlink "$link" || exit
  done) || return
  find "$root" -maxdepth 1 -type d \\( -name 'runtime-*' -o -name 'rur-*' \\) -mmin +1440 | while IFS= read -r old; do
    case "$nl$links$nl" in
      *"$nl$old$nl"*|*"$nl$old/node_modules$nl"*) ;;
      *) mv -- "$old" "$stage" ;;
    esac
  done
}
prune >/dev/null 2>&1 || :
printf '%s\\n' "$tools/node" "$profile"
`;

export async function prepareLinux(
  distro: string,
  root: string,
  home: string,
  signal: AbortSignal,
) {
  const exec = promisify(execFile);
  const options = { windowsHide: true, signal, env: { ...process.env, WSL_UTF8: "1" } };
  const archive = await readFile(join(root, renderer, "archive.sha256"), "utf8").catch(() => "");
  // Keep the installed app's on-demand web renderer separate from the complete development build.
  const manifest = await readFile(join(root, renderer, "download.json")).catch(() => undefined);
  const rur = manifest
    ? createHash("sha256").update(manifest).digest("hex")
    : /^[a-f0-9]{64}$/.test(archive)
      ? archive
      : "";
  const probe = exec(
    wslExecutable(),
    [
      "-d",
      distro,
      "--cd",
      "~",
      "--exec",
      "sh",
      "-c",
      'uname -r; [ ! -d "$HOME/.local/share/rofoundry/$1" ] || echo staged',
      "rofoundry",
      rendererHome(rur),
    ],
    { ...options, timeout: 45000 },
  );
  probe.child.stdin?.end();
  const [version = "", staged] = await probe.then(
    ({ stdout }) => stdout.trim().split(/\r?\n/),
    () => [],
  );
  if (!/microsoft.*wsl2/i.test(version))
    throw new WslError({
      message: "Start this WSL2 distribution in a terminal and finish Linux setup first.",
    });
  const { stdout: bundle } = await exec(
    join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"),
    [
      "-czf",
      "-",
      "--exclude=node_modules",
      "--exclude=.git",
      "--exclude=.forge",
      "--exclude=out",
      "--exclude=include",
      "--exclude=rur-native.exe",
      "apps/server/dist/server.cjs",
      "apps/server/dist/speechWorker.cjs",
      "apps/server/drizzle",
      "packages/game-template/template",
      ...(rur && !staged ? [renderer] : []),
    ],
    {
      cwd: root,
      signal,
      windowsHide: true,
      timeout: 30000,
      encoding: "buffer",
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  const digest = createHash("sha256").update(bundle).digest("hex");
  const task = exec(
    wslExecutable(),
    [
      "-d",
      distro,
      "--cd",
      "~",
      "--exec",
      "sh",
      "-c",
      setup,
      "rofoundry",
      digest,
      profileId(home),
      rur,
    ],
    { ...options, timeout: 480000 },
  );
  task.child.stdin?.on("error", () => {}).end(bundle);
  const { stdout } = await task.catch((cause: unknown) => {
    const stderr = cause instanceof Error && "stderr" in cause ? String(cause.stderr) : "";
    throw new WslError({
      message:
        /Rofoundry: (.+)/.exec(stderr)?.[1] ??
        "Could not prepare WSL. Finish Linux setup in your terminal, check the network and retry.",
    });
  });
  const [node, profile] = stdout.trim().split(/\r?\n/);
  if (
    !node?.startsWith("/") ||
    !profile?.startsWith("/") ||
    !profile.endsWith("/" + profileId(home))
  )
    throw new WslError({ message: "Invalid WSL runtime location." });
  return { node, profile };
}
