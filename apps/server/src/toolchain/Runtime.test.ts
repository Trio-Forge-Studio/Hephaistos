import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Schema from "effect/Schema";
import { expect, it, onTestFinished, vi } from "vitest";
import { Archive, runtimePackage } from "./Runtime.ts";

const signal = new AbortController().signal;
const checksum = (data: Uint8Array) => createHash("sha512").update(data).digest("base64");

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "rofoundry runtime "));
  onTestFinished(() => {
    vi.unstubAllGlobals();
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  });
  const local = join(home, "package", "vendor");
  mkdirSync(join(local, "bin"), { recursive: true });
  const file = (path: string, value: string) => {
    writeFileSync(join(local, path), value);
    return {
      path,
      size: Buffer.byteLength(value),
      sha256: createHash("sha256").update(value).digest("hex"),
    };
  };
  const files = [file("bin/tool.exe", "pinned"), file("helper.dll", "helper")];
  const bytes = execFileSync("tar", ["-czf", "-", "-C", home, "package"], { windowsHide: true });
  const archive = Schema.decodeUnknownSync(Archive)({
    url: "https://registry.npmjs.org/fixture.tgz",
    sha512: checksum(bytes),
    root: "package/vendor",
    files,
  });
  const fetch = vi.fn(async () => new Response(new Uint8Array(bytes)));
  vi.stubGlobal("fetch", fetch);
  return {
    home,
    local,
    archive,
    fetch,
    parent: join(home, "toolchain", "codex"),
    tool: runtimePackage(home, "codex", archive),
  };
}

it("keeps discovery passive, shares one transfer and reuses the tool offline after a restart", async () => {
  const { home, archive, tool, fetch, parent } = fixture();
  expect(await tool.find(signal)).toBeUndefined();
  expect(existsSync(parent)).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
  const [first, second] = await Promise.all([tool.ensure(signal), tool.ensure(signal)]);
  expect(first).toBe(second);
  expect(fetch).toHaveBeenCalledOnce();
  expect(readFileSync(join(first, "bin/tool.exe"), "utf8")).toBe("pinned");
  fetch.mockRejectedValue(new Error("offline"));
  expect(await runtimePackage(home, "codex", archive).ensure(signal)).toBe(first);
  expect(fetch).toHaveBeenCalledOnce();
  expect(readdirSync(parent)).toHaveLength(1);
});

it("uses a matching local install and leaves a mismatched one untouched", async () => {
  const { home, local, archive, fetch } = fixture();
  const tool = runtimePackage(home, "codex", archive, local);
  expect(await tool.ensure(signal)).toBe(local);
  expect(fetch).not.toHaveBeenCalled();
  writeFileSync(join(local, "helper.dll"), "other!");
  expect(await tool.find(signal)).toBeUndefined();
  expect(await tool.ensure(signal)).not.toBe(local);
  expect(readFileSync(join(local, "helper.dll"), "utf8")).toBe("other!");
  expect(fetch).toHaveBeenCalledOnce();
});

it("rejects a corrupt archive before extraction and a valid archive with the wrong files", async () => {
  const { home, archive, tool, fetch, parent } = fixture();
  fetch.mockResolvedValueOnce(new Response("not a tarball"));
  await expect(tool.ensure(signal)).rejects.toThrow("checksum mismatch");
  expect(readdirSync(parent)).toEqual([]);
  const invalid = runtimePackage(home, "codex", { ...archive, root: "package" });
  await expect(invalid.ensure(signal)).rejects.toThrow("extracted files");
  expect(readdirSync(parent)).toEqual([]);
  expect(await tool.ensure(signal)).toBe(await tool.find(signal));
});

it("repairs same-size edits and missing helper files, including on a warm cache", async () => {
  const { tool, fetch } = fixture();
  const installed = await tool.ensure(signal);
  expect(await tool.find(signal)).toBe(installed);
  writeFileSync(join(installed, "bin/tool.exe"), "broken");
  expect(await tool.find(signal)).toBeUndefined();
  await tool.ensure(signal);
  expect(readFileSync(join(installed, "bin/tool.exe"), "utf8")).toBe("pinned");
  rmSync(join(installed, "helper.dll"));
  await tool.ensure(signal);
  expect(readFileSync(join(installed, "helper.dll"), "utf8")).toBe("helper");
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("preserves the previous version on failure and prunes it after a successful update", async () => {
  const { parent, tool, fetch } = fixture();
  const previous = join(parent, "a".repeat(32));
  mkdirSync(previous, { recursive: true });
  mkdirSync(join(parent, ".install"));
  writeFileSync(join(parent, ".install", "archive.tgz"), "interrupted");
  writeFileSync(join(parent, "keep"), "unrelated");
  fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(tool.ensure(signal)).rejects.toThrow("HTTP 503");
  expect(existsSync(join(parent, ".install"))).toBe(false);
  expect(existsSync(previous)).toBe(true);
  await tool.ensure(signal);
  expect(existsSync(previous)).toBe(false);
  expect(existsSync(join(parent, "keep"))).toBe(true);
});

it("lets one caller cancel while another still needs the transfer", async () => {
  const { tool, fetch } = fixture();
  const controller = new AbortController();
  const first = tool.ensure(controller.signal);
  const second = tool.ensure(signal);
  controller.abort();
  await expect(first).rejects.toMatchObject({ name: "AbortError" });
  expect(await second).toBe(await tool.find(signal));
  expect(fetch).toHaveBeenCalledOnce();
});

it("discards a cancelled download and allows immediate retry", async () => {
  const { tool, parent, fetch } = fixture();
  const started = Promise.withResolvers<void>();
  fetch.mockImplementationOnce(
    async () =>
      new Response(
        new ReadableStream({
          start(stream) {
            stream.enqueue(Buffer.from("partial"));
            started.resolve();
          },
        }),
      ),
  );
  const controller = new AbortController();
  const first = tool.ensure(controller.signal);
  await started.promise;
  controller.abort();
  await expect(first).rejects.toMatchObject({ name: "AbortError" });
  await tool.ensure(signal);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(readdirSync(parent)).toHaveLength(1);
});

it("rejects absolute paths, parent traversal and invalid integrity in packaged manifests", () => {
  const { archive } = fixture();
  for (const root of ["../package", "C:/temp", "/package", "package\\..\\bin"])
    expect(Schema.is(Archive)({ ...archive, root })).toBe(false);
  expect(Schema.is(Archive)({ ...archive, sha512: "" })).toBe(false);
  expect(Schema.is(Archive)({ ...archive, files: [] })).toBe(false);
});
