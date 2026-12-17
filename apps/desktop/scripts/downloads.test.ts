import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { downloadsUrl } from "@rofoundry/contracts/release";
import { expect, test, vi } from "vitest";
import { signRequest } from "./downloads.ts";
import { publishDownloads, releaseUploads, staleCanaries } from "./publish-downloads.ts";

// The examples in Amazon's Signature Version 4 documentation for S3.
const credentials = {
  accessKeyId: "AKIAIOSFODNN7EXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
};
const sign = (method: string, path: string, headers: Record<string, string>, body = "") =>
  signRequest({
    method,
    url: new URL(`https://examplebucket.s3.amazonaws.com${path}`),
    headers,
    body,
    credentials,
    region: "us-east-1",
    service: "s3",
    now: new Date("2013-05-24T00:00:00Z"),
  }).authorization;

test("signs S3 requests like Amazon's published examples", () => {
  expect(sign("GET", "/test.txt", { Range: "bytes=0-9" })).toBe(
    "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, " +
      "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, " +
      "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
  );
  expect(
    sign(
      "PUT",
      "/test$file.text",
      { Date: "Fri, 24 May 2013 00:00:00 GMT", "x-amz-storage-class": "REDUCED_REDUNDANCY" },
      "Welcome to Amazon S3.",
    ),
  ).toBe(
    "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, " +
      "SignedHeaders=date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class, " +
      "Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd",
  );
  expect(sign("GET", "/?max-keys=2&prefix=J", {})).toBe(
    "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, " +
      "SignedHeaders=host;x-amz-content-sha256;x-amz-date, " +
      "Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7",
  );
});

test("a release uploads its files before the feeds, and only stable writes latest.yml", () => {
  const story = { file: "story.tar.gz", key: "tools/story.tar.gz", sha256: "" };
  const setup = join("out", "windows", "Rofoundry-Setup-1.2.3-x64.exe");
  const keys = (channel: "canary" | "stable") =>
    releaseUploads(channel, setup, story).map(({ key }) => key);
  expect(keys("canary")).toEqual([
    "tools/story.tar.gz",
    "win/Rofoundry-Setup-1.2.3-x64.exe",
    "win/Rofoundry-Setup-1.2.3-x64.exe.blockmap",
    "win/canary.yml",
  ]);
  expect(keys("stable")).toEqual([
    "tools/story.tar.gz",
    "win/Rofoundry-Setup-1.2.3-x64.exe",
    "win/Rofoundry-Setup-1.2.3-x64.exe.blockmap",
    "win/Rofoundry-Setup-x64.exe",
    "win/latest.yml",
    "win/canary.yml",
  ]);
  const stable = releaseUploads("stable", setup, story);
  expect(stable.filter((upload) => upload.key.endsWith(".yml")).map(({ file }) => file)).toEqual([
    join("out", "windows", "latest.yml"),
    join("out", "windows", "latest.yml"),
  ]);
  expect(stable.find((upload) => upload.key === "win/Rofoundry-Setup-x64.exe")).toMatchObject({
    file: setup,
    cacheControl: "no-cache",
    contentDisposition: 'attachment; filename="Rofoundry-Setup-1.2.3-x64.exe"',
  });
});

test("pruning keeps the newest canaries by version and every stable installer", () => {
  const files = (version: string) => [
    `win/Rofoundry-Setup-${version}-x64.exe`,
    `win/Rofoundry-Setup-${version}-x64.exe.blockmap`,
  ];
  const keys = [
    ...files("0.4.1-canary.20261217.9"),
    ...files("0.4.1-canary.20261217.10"),
    ...files("0.4.1"),
    ...files("0.4.2-canary.20261216.1"),
    ...files("0.4.0"),
    "win/Rofoundry-Setup-x64.exe",
    "win/canary.yml",
    "win/latest.yml",
  ];
  expect(staleCanaries(keys, 2)).toEqual(files("0.4.1-canary.20261217.9"));
  expect(staleCanaries(keys, 1)).toEqual([
    ...files("0.4.1-canary.20261217.9"),
    ...files("0.4.1-canary.20261217.10"),
  ]);
  expect(staleCanaries(keys, 3)).toEqual([]);
});

test("publishing signs each request for R2, reads every file back and prunes old canaries", async ({
  onTestFinished,
}) => {
  const dir = await mkdtemp(join(tmpdir(), "rofoundry-downloads-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const story = { file: join(dir, "story.tar.gz"), key: "tools/story.tar.gz", sha256: "" };
  await writeFile(story.file, "story");
  const bucket = new Map<string, { body: string; headers: Headers }>();
  const seeded = (version: string) => {
    for (const key of [
      `win/Rofoundry-Setup-${version}-x64.exe`,
      `win/Rofoundry-Setup-${version}-x64.exe.blockmap`,
    ])
      bucket.set(key, { body: "old", headers: new Headers() });
  };
  for (let sequence = 1; sequence <= 22; sequence++) seeded(`1.2.3-canary.20261201.${sequence}`);
  seeded("1.2.2");
  let stale = false;
  let listing = true;
  const deleted: string[] = [];
  const fake: typeof fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    if (url.host === "account.r2.cloudflarestorage.com") {
      expect(headers.get("authorization")).toMatch(
        /^AWS4-HMAC-SHA256 Credential=key\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]*host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
      );
      const key = url.pathname.replace(/^\/bucket\/?/, "");
      if (method === "PUT") {
        const body = init?.body instanceof Uint8Array ? Buffer.from(init.body).toString() : "";
        bucket.set(key, { body, headers });
        return new Response(null, { status: 200 });
      }
      if (method === "DELETE") {
        deleted.push(key);
        bucket.delete(key);
        return new Response(null, { status: 204 });
      }
      if (!listing) return new Response(null, { status: 403 });
      // Fifteen keys a page, so the listing has to follow its continuation token.
      const prefix = url.searchParams.get("prefix") ?? "";
      const all = [...bucket.keys()].filter((name) => name.startsWith(prefix)).toSorted();
      const from = Number(url.searchParams.get("continuation-token") ?? 0);
      const page = all.slice(from, from + 15);
      const more = from + 15 < all.length;
      return new Response(
        `<ListBucketResult>${page.map((name) => `<Contents><Key>${name}</Key></Contents>`).join("")}` +
          `<IsTruncated>${more}</IsTruncated>` +
          (more ? `<NextContinuationToken>${from + 15}</NextContinuationToken>` : "") +
          "</ListBucketResult>",
      );
    }
    expect(url.origin).toBe(downloadsUrl);
    expect(url.searchParams.get("check")).toBeTruthy();
    const object = bucket.get(url.pathname.slice(1));
    if (!object) return new Response(null, { status: 404 });
    const body = stale && url.pathname.endsWith(".yml") ? "version: 1.2.2\n" : object.body;
    return new Response(method === "HEAD" ? null : body, {
      headers: { "content-length": String(Buffer.byteLength(body)) },
    });
  });
  const lines: string[] = [];
  const publish = async (version: string) => {
    const setup = join(dir, `Rofoundry-Setup-${version}-x64.exe`);
    await writeFile(setup, `installer ${version}`);
    await writeFile(`${setup}.blockmap`, "blockmap");
    await writeFile(join(dir, "latest.yml"), `version: ${version}\n`);
    return publishDownloads({
      uploads: releaseUploads("canary", setup, story),
      accountId: "account",
      bucket: "bucket",
      credentials: { accessKeyId: "key", secretAccessKey: "secret" },
      version,
      fetch: fake,
      log: (line) => lines.push(line),
    });
  };

  const first = "1.2.3-canary.20261217.1";
  await publish(first);
  expect(bucket.get("win/canary.yml")?.body).toBe(`version: ${first}\n`);
  expect(bucket.get("win/canary.yml")?.headers.get("cache-control")).toBe("no-cache");
  expect(bucket.get(`win/Rofoundry-Setup-${first}-x64.exe`)?.headers.get("cache-control")).toBe(
    "public, max-age=31536000, immutable",
  );
  // 23 canaries are in the bucket, so the three oldest go, and the stable stays.
  expect(deleted.toSorted()).toEqual(
    [1, 2, 3].flatMap((sequence) => [
      `win/Rofoundry-Setup-1.2.3-canary.20261201.${sequence}-x64.exe`,
      `win/Rofoundry-Setup-1.2.3-canary.20261201.${sequence}-x64.exe.blockmap`,
    ]),
  );
  expect(bucket.has("win/Rofoundry-Setup-1.2.2-x64.exe")).toBe(true);

  // A run that rebuilds a version the feed already serves stops before it uploads anything.
  const installer = bucket.get(`win/Rofoundry-Setup-${first}-x64.exe`);
  await expect(publish(first)).rejects.toThrow(/already serves 1\.2\.3-canary\.20261217\.1/);
  expect(bucket.get(`win/Rofoundry-Setup-${first}-x64.exe`)).toBe(installer);

  // A listing the key may not read leaves a warning, not a failed release.
  listing = false;
  await publish("1.2.3-canary.20261217.2");
  expect(lines.at(-1)).toMatch(/^::warning::Could not prune old canaries/);

  stale = true;
  await expect(publish("1.2.3-canary.20261217.3")).rejects.toThrow(/win\/canary\.yml/);
});
