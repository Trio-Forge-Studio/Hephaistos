import { readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { downloadsBucket } from "@rofoundry/contracts/release";
import { type Credentials, downloadUrl, signRequest, storyArchive } from "./downloads.ts";

type Upload = {
  key: string;
  file: string;
  contentType: string;
  cacheControl: string;
  contentDisposition?: string;
};

const immutable = "public, max-age=31536000, immutable";
// The feeds and the fixed installer link change in place, so the edge must not keep a copy.
const changing = "no-cache";
const binary = "application/octet-stream";

/**
 * What one release writes, in order. A feed file goes last, so no installed build reads a
 * version whose installer is not there yet. Canary never touches latest.yml. Stable also
 * rewrites canary.yml, because a stable release is newer than every canary before it.
 */
export function releaseUploads(channel: "canary" | "stable", setup: string, story = storyArchive) {
  const name = basename(setup);
  const metadata = join(dirname(setup), "latest.yml");
  const feed = (file: string): Upload => ({
    key: `win/${file}`,
    file: metadata,
    contentType: "text/yaml",
    cacheControl: changing,
  });
  return [
    { key: story.key, file: story.file, contentType: "application/gzip", cacheControl: immutable },
    { key: `win/${name}`, file: setup, contentType: binary, cacheControl: immutable },
    {
      key: `win/${name}.blockmap`,
      file: `${setup}.blockmap`,
      contentType: binary,
      cacheControl: immutable,
    },
    ...(channel === "stable"
      ? [
          {
            key: "win/Rofoundry-Setup-x64.exe",
            file: setup,
            contentType: binary,
            cacheControl: changing,
            contentDisposition: `attachment; filename="${name}"`,
          },
          feed("latest.yml"),
        ]
      : []),
    feed("canary.yml"),
  ] satisfies Upload[];
}

export async function publishDownloads(input: {
  uploads: Upload[];
  accountId: string;
  bucket: string;
  credentials: Credentials;
  fetch?: typeof fetch;
  log?: (line: string) => void;
}) {
  const request = input.fetch ?? fetch;
  const log = input.log ?? console.log;
  const endpoint = `https://${input.accountId}.r2.cloudflarestorage.com/${input.bucket}`;

  const put = (upload: Upload, body: Buffer, attempt: number): Promise<Response | undefined> => {
    const url = new URL(`${endpoint}/${upload.key}`);
    const headers = signRequest({
      method: "PUT",
      url,
      headers: {
        "content-type": upload.contentType,
        "cache-control": upload.cacheControl,
        ...(upload.contentDisposition ? { "content-disposition": upload.contentDisposition } : {}),
      },
      body,
      credentials: input.credentials,
      region: "auto",
      service: "s3",
      now: new Date(),
    });
    return request(url, { method: "PUT", headers, body: new Uint8Array(body) }).then(
      (response) =>
        response.status < 500 || attempt === 3 ? response : retry(upload, body, attempt),
      () => (attempt === 3 ? undefined : retry(upload, body, attempt)),
    );
  };
  const retry = (upload: Upload, body: Buffer, attempt: number) =>
    new Promise((resolve) => setTimeout(resolve, 5000 * attempt)).then(() =>
      put(upload, body, attempt + 1),
    );
  const upload = async (next: Upload) => {
    const body = await readFile(next.file);
    const response = await put(next, body, 1);
    if (!response?.ok) {
      const detail = response ? `HTTP ${response.status}: ${await response.text()}` : "no response";
      throw new Error(`Could not upload ${next.key} (${detail}).`);
    }
    log(`Uploaded ${next.key} (${body.length} bytes).`);
  };
  // One at a time and in order: a feed must not go up before its installer.
  await input.uploads.reduce(
    (previous: Promise<void>, next) => previous.then(() => upload(next)),
    Promise.resolve(),
  );

  // Read every file back through the public host, past the edge cache.
  const check = Date.now().toString(36);
  await Promise.all(
    input.uploads.map(async (next) => {
      const url = `${downloadUrl(next.key)}?check=${check}`;
      const expected = await readFile(next.file);
      const response = await request(url, { method: "HEAD", cache: "no-store" });
      const length = Number(response.headers.get("content-length"));
      if (!response.ok || length !== expected.length) {
        throw new Error(
          `${url} answered HTTP ${response.status} with ${length} bytes, expected ${expected.length}.`,
        );
      }
      if (next.contentType !== "text/yaml") return;
      const served = await request(url, { cache: "no-store" }).then((r) => r.text());
      if (served !== expected.toString("utf8")) throw new Error(`${url} serves an older feed.`);
    }),
  );
  log(`Verified ${input.uploads.length} files on ${new URL(downloadUrl("")).host}.`);
}

if (import.meta.main) {
  const { CHANNEL, SETUP, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY } = process.env;
  if (
    (CHANNEL !== "canary" && CHANNEL !== "stable") ||
    !SETUP ||
    !R2_ACCOUNT_ID ||
    !R2_ACCESS_KEY_ID ||
    !R2_SECRET_ACCESS_KEY
  ) {
    throw new Error(
      "Set CHANNEL, SETUP, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY. " +
        "The Windows release workflow sets them from the downloads environment.",
    );
  }
  await publishDownloads({
    uploads: releaseUploads(CHANNEL, SETUP),
    accountId: R2_ACCOUNT_ID,
    bucket: downloadsBucket("prod"),
    credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
  });
}
