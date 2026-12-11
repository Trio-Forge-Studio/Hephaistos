import type { Project } from "@hephaistos/contracts";
import { Folder } from "lucide-react";
import { StarterBrick } from "./StarterBrick.tsx";

export function Workspace({ project }: { readonly project: Project }) {
  return (
    <section className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto p-6 text-center">
      <div className="my-auto flex max-w-full flex-col items-center pb-10">
        <StarterBrick />
        <h1 className="max-w-full text-2xl font-semibold tracking-tight wrap-anywhere">
          {project.name}
        </h1>
        <div className="mt-3 flex max-w-full items-center gap-2 text-muted">
          <Folder size={15} />
          <h2 className="sr-only">Project folder</h2>
          <p className="font-mono text-[13px] break-all select-all">{project.folder}</p>
        </div>
      </div>
    </section>
  );
}
