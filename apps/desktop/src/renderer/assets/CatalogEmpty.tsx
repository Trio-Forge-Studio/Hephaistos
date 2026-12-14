import { LayoutGrid, PanelsTopLeft, Search } from "lucide-react";
import { kindIcons, type TypeFilter } from "./catalogModel.ts";

const categories = {
  all: [LayoutGrid, "No assets yet"],
  thumbnail: [kindIcons.thumbnail, "No thumbnails yet"],
  ui: [PanelsTopLeft, "No UI available to preview"],
  icon: [kindIcons.icon, "No icons yet"],
  image: [kindIcons.image, "No images yet"],
  model: [kindIcons.model, "No 3D models yet"],
  audio: [kindIcons.sound, "No audio yet"],
} as const;

export function CatalogEmpty({
  kind,
  onClear,
}: {
  kind: TypeFilter;
  onClear?: (() => void) | undefined;
}) {
  const [CategoryIcon, message] = categories[kind];
  const Icon = onClear ? Search : CategoryIcon;
  return (
    <div className="m5-catalog-empty">
      <Icon size={32} strokeWidth={1.5} aria-hidden />
      <p className="text-sm font-medium text-ink" role="status">
        {onClear ? (kind === "ui" ? "No matching UI previews" : "No matching assets") : message}
      </p>
      {onClear && (
        <button type="button" className="secondary" onClick={onClear}>
          {kind === "ui" ? "Clear search" : "Clear filters"}
        </button>
      )}
    </div>
  );
}
