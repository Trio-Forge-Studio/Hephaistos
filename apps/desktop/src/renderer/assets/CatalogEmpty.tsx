import { useMessages } from "../i18n/runtime.ts";
import { LayoutGrid, PanelsTopLeft, Search } from "lucide-react";
import { kindIcons, type TypeFilter } from "./catalogModel.ts";

const categories = {
  all: LayoutGrid,
  thumbnail: kindIcons.thumbnail,
  ui: PanelsTopLeft,
  icon: kindIcons.icon,
  image: kindIcons.image,
  model: kindIcons.model,
  audio: kindIcons.sound,
} as const;

export function CatalogEmpty({
  kind,
  onClear,
}: {
  kind: TypeFilter;
  onClear?: (() => void) | undefined;
}) {
  const t = useMessages();
  const Icon = onClear ? Search : categories[kind];
  return (
    <div className="m5-catalog-empty">
      <Icon size={32} strokeWidth={1.5} aria-hidden />
      <p className="text-sm font-medium text-ink" role="status">
        {onClear ? (kind === "ui" ? t.assets.noUI : t.assets.noAssets) : t.assets.empty[kind]}
      </p>
      {onClear && (
        <button type="button" className="secondary" onClick={onClear}>
          {kind === "ui" ? t.assets.clearSearch : t.assets.clearFilters}
        </button>
      )}
    </div>
  );
}
