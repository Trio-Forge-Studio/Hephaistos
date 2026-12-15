import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect, it } from "vitest";
import { runtimeHome, setup, wslExecutable } from "./Setup.ts";

const distro = process.env.HEPHAISTOS_TEST_WSL;
const digest = "a".repeat(64);
const renderer = "apps/desktop/dist-electron/rur";
const entries = [
  [runtimeHome, "old", "current", "keep"],
  [`rur-0.20.0-${digest}`, "old", "current", "keep"],
  ["runtime-0.0.0-older", "old", "profiles/other", "keep"],
  [`rur-0.20.0-${"b".repeat(64)}`, "old", "profiles/other", "keep"],
  ["runtime-0.0.0-unlinked", "old", null, "remove"],
  [`rur-0.20.0-${"c".repeat(64)}`, "old", null, "remove"],
  ["runtime-0.0.0-fresh", "now", null, "keep"],
  ["runtime-0.0.0-staging", "old", "install.live0000", "keep"],
  ["runtime-0.0.0-crashed", "old", "install.stale000", "remove"],
  ["runtime-0.0.0-readonly", "old", null, "keep"],
  ["install.live0000", "now", null, "keep"],
  ["install.stale000", "old", null, "remove"],
] as const;

const fixture = entries
  .map(([name, age, owner]) => {
    const runtime = name.startsWith("runtime-");
    const target = runtime ? `${name}/node_modules` : name;
    const lines = [`mkdir -p ${target}`];
    if (name === runtimeHome) {
      lines.push(
        `printf '%s\\n' '#!/bin/sh' 'echo v${name.split("-")[1]}' > ${name}/node`,
        `chmod +x ${name}/node`,
      );
    }
    if (owner && owner !== "current") {
      const link = `${owner}/app/${runtime ? "node_modules" : renderer}`;
      lines.push(`mkdir -p "$(dirname ${link})"`, `ln -s "$PWD/${target}" ${link}`);
    }
    if (age === "old") lines.push(`touch -d '2 days ago' ${name}`);
    if (name.endsWith("-readonly")) lines.push(`chmod 555 ${name}`);
    return lines.join("\n");
  })
  .join("\n");

it.skipIf(!distro)(
  "prunes unused Linux tools only when no other setup is running",
  async () => {
    const options = { windowsHide: true, env: { ...process.env, WSL_UTF8: "1" }, timeout: 60000 };
    const args = ["-d", distro ?? "", "--cd", "~", "--exec"];
    const wsl = (command: string[], input?: string | Buffer) =>
      execFileSync(wslExecutable(), [...args, ...command], {
        ...options,
        input,
        encoding: "utf8",
      }).trimEnd();
    const temp = await mkdtemp(join(tmpdir(), "hephaistos-setup-"));
    try {
      await writeFile(join(temp, "server.cjs"), "");
      const bundle = execFileSync(
        join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"),
        ["-czf", "-", "server.cjs"],
        { cwd: temp, windowsHide: true },
      );
      const sha = createHash("sha256").update(bundle).digest("hex");
      const home = wsl([
        "sh",
        "-c",
        "mkdir -p ~/.cache && mktemp -d ~/.cache/hephaistos-setup-test.XXXXXXXX",
      ]);
      expect(home).toMatch(/^\/(?:[^/\r\n]+\/)*\.cache\/hephaistos-setup-test\.[a-zA-Z0-9]{8}$/);
      const env = ["env", `HOME=${home}`];
      const root = `${home}/.local/share/hephaistos`;
      const shell = (script: string) =>
        wsl(
          [...env, "sh", "-s"],
          `set -eu\nmkdir -p "$HOME/.local/share/hephaistos"\ncd "$HOME/.local/share/hephaistos"\n${script}\n`,
        );
      const run = () => {
        const stdout = wsl(
          [...env, "sh", "-c", setup, "hephaistos", sha, "current", digest],
          bundle,
        );
        expect(stdout.split(/\r?\n/)).toEqual([
          `${root}/${runtimeHome}/node`,
          `${root}/profiles/current`,
        ]);
        return shell(
          "find . -maxdepth 1 -type d \\( -name 'runtime-*' -o -name 'rur-*' -o -name 'install.*' \\) -printf '%f\\n'",
        )
          .split(/\r?\n/)
          .toSorted();
      };
      try {
        shell(fixture);
        const holder = spawn(
          wslExecutable(),
          [...args, ...env, "flock", "-s", root, "sh", "-c", "echo held; cat >/dev/null"],
          options,
        );
        const closed = once(holder, "close");
        try {
          const lines = createInterface({ input: holder.stdout });
          expect((await lines[Symbol.asyncIterator]().next()).value).toBe("held");
          expect(run()).toEqual(entries.map(([name]) => name).toSorted());
        } finally {
          holder.stdin.end();
          expect((await closed)[0]).toBe(0);
        }
        const survivors = run();

        expect(survivors).toEqual(
          entries
            .filter(([, , , fate]) => fate === "keep")
            .map(([name]) => name)
            .toSorted(),
        );
        shell(`test -d profiles/other/app/node_modules && test -d profiles/other/app/${renderer}`);
      } finally {
        wsl([
          ...env,
          "sh",
          "-c",
          'case "$HOME" in "$PWD"/.cache/hephaistos-setup-test.????????) chmod -R u+w "$HOME" && rm -rf -- "$HOME";; *) exit 1;; esac',
        ]);
      }
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  },
  120000,
);
