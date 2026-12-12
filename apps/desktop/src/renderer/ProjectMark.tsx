import type { Project } from "@hephaistos/contracts";
import { FolderClosed } from "lucide-react";
import { lazy, Suspense } from "react";

const LucideMark = lazy(() => import("./LucideMark.tsx"));

export function ProjectMark({
  project: { icon },
  size = 16,
  active = false,
}: {
  project: Pick<Project, "icon">;
  size?: number;
  active?: boolean;
}) {
  if (icon.kind === "logo")
    return <img alt="" src={icon.src} width={size} height={size} className="shrink-0 rounded-sm" />;
  if (icon.kind === "emoji")
    return (
      <span
        aria-hidden
        className="grid shrink-0 place-items-center leading-none"
        style={{ width: size, height: size, fontSize: size }}
      >
        {icon.value}
      </span>
    );

  const folder = (
    <FolderClosed aria-hidden size={size} className={active ? "text-ember" : undefined} />
  );
  if (icon.kind === "automatic") return folder;
  return (
    <Suspense fallback={folder}>
      <LucideMark
        name={icon.name}
        size={size}
        color={icon.color ?? (active ? "var(--color-ember)" : "currentColor")}
      />
    </Suspense>
  );
}
