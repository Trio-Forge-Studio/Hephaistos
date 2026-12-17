import type { Asset, AssetMime, AssetRevision } from "@rofoundry/contracts";
import {
  Box,
  Image,
  LayoutGrid,
  Monitor,
  Music2,
  PanelsTopLeft,
  Shapes,
  Waves,
} from "lucide-react";

export const kindIcons = {
  thumbnail: Monitor,
  icon: Shapes,
  image: Image,
  model: Box,
  sound: Waves,
  music: Music2,
};

export const typeFilters = [
  { value: "all", Icon: LayoutGrid },
  { value: "thumbnail", Icon: kindIcons.thumbnail },
  { value: "ui", Icon: PanelsTopLeft },
  { value: "icon", Icon: kindIcons.icon },
  { value: "image", Icon: kindIcons.image },
  { value: "model", Icon: kindIcons.model },
  { value: "audio", Icon: kindIcons.sound },
] as const;

export type TypeFilter = (typeof typeFilters)[number]["value"];

export type StatusFilter = AssetRevision["status"] | "all" | "favorites";

export interface CatalogFilters {
  readonly kind: TypeFilter;
  readonly status: StatusFilter;
  readonly query: string;
}

export const emptyFilters: CatalogFilters = { kind: "all", status: "all", query: "" };

export function filterAssets(assets: readonly Asset[], { kind, status, query }: CatalogFilters) {
  const term = query.trim().toLowerCase();
  if (term === "" && kind === "all" && status === "all") return assets;
  return assets.filter(
    (asset) =>
      (kind === "all" ||
        asset.kind === kind ||
        (kind === "audio" && (asset.kind === "sound" || asset.kind === "music"))) &&
      (status === "all" ||
        (status === "favorites" ? asset.favorite : asset.revisions[0].status === status)) &&
      (term === "" || asset.name.toLowerCase().includes(term)),
  );
}

export const formats = {
  "image/png": "PNG",
  "audio/wav": "WAV",
  "audio/mpeg": "MP3",
  "model/gltf-binary": "GLB",
  "model/fbx": "FBX",
} satisfies Record<AssetMime, string>;

export function robloxFormatSupported(mime: AssetMime) {
  return mime === "image/png" || mime === "audio/mpeg" || mime === "model/fbx";
}

export function downloadName(revision: AssetRevision, mime: AssetMime) {
  const name = revision.name.replace(/[<>:"/\\|?*\p{Cc}]/gu, "_");
  return `${name} - v${revision.version}.${formats[mime].toLowerCase()}`;
}
