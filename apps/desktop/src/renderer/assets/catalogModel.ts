import type { Asset, AssetKind, AssetMime, AssetRevision } from "@hephaistos/contracts";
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

export const kindLabels = {
  thumbnail: "Thumbnail",
  icon: "Icon",
  image: "Image",
  model: "3D model",
  sound: "Sound",
  music: "Music",
} satisfies Record<AssetKind, string>;

export const kindIcons = {
  thumbnail: Monitor,
  icon: Shapes,
  image: Image,
  model: Box,
  sound: Waves,
  music: Music2,
};

export const typeFilters = [
  { value: "all", label: "All", Icon: LayoutGrid },
  { value: "thumbnail", label: "Thumbnails", Icon: kindIcons.thumbnail },
  { value: "ui", label: "UI", Icon: PanelsTopLeft },
  { value: "icon", label: "Icons", Icon: kindIcons.icon },
  { value: "image", label: "Images", Icon: kindIcons.image },
  { value: "model", label: "3D", Icon: kindIcons.model },
  { value: "audio", label: "Audio", Icon: kindIcons.sound },
] as const;

export type TypeFilter = (typeof typeFilters)[number]["value"];

export const statusLabels = {
  all: "All statuses",
  review: "Needs review",
  draft: "Draft",
  accepted: "Accepted",
  uploaded: "On Roblox",
  favorites: "Favorites",
};

export type StatusFilter = keyof typeof statusLabels;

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

export const generatorLabels = {
  local: "Local preset",
  chatgpt: "GPT Image · ChatGPT plan",
  openai: "GPT Image · API key",
  agent: "Blender AI",
  blender: "Blender",
  meshy: "Meshy",
  elevenlabs: "ElevenLabs",
} satisfies Record<AssetRevision["generator"], string>;

export function robloxFormatSupported(mime: AssetMime) {
  return mime === "image/png" || mime === "audio/mpeg" || mime === "model/fbx";
}

export function downloadName(revision: AssetRevision, mime: AssetMime) {
  const name = revision.name.replace(/[<>:"/\\|?*\p{Cc}]/gu, "_");
  return `${name} - v${revision.version}.${formats[mime].toLowerCase()}`;
}
