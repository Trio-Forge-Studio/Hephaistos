import { messagesAtom, registry } from "./i18n/runtime.ts";
const signatures = new Map<string, (header: string) => boolean>([
  ["image/png", (header) => header.startsWith("\x89PNG\r\n\x1a\n")],
  ["image/jpeg", (header) => header.startsWith("\xff\xd8\xff")],
  ["image/webp", (header) => header.startsWith("RIFF") && header.endsWith("WEBP")],
]);
export const imageTypes = Array.from(signatures.keys());

export async function projectImage(file: File, kind: "logo" | "artwork") {
  const matches = signatures.get(file.type);
  const t = registry.get(messagesAtom);
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (file.size > 5 * 1024 * 1024 || !matches?.(String.fromCharCode(...header)))
    throw new Error(t.projects.invalidImage);
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = kind === "logo" ? 64 : 480;
    canvas.height = kind === "logo" ? 64 : 368;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(t.projects.resizeError);
    const fit = kind === "logo" ? Math.min : Math.max;
    const scale = fit(canvas.width / image.width, canvas.height / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    return canvas.toDataURL("image/png");
  } finally {
    image.close();
  }
}
