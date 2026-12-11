import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";

import type { Project } from "@hephaistos/contracts";
import type { AppInfo } from "../shared/bootstrap.ts";
import { appInfoAtom, projectsAtom } from "./atoms.ts";

export function App() {
  return (
    <div className="flex h-full">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <header className="border-b border-line px-8 py-5">
          <h1 className="text-lg font-semibold">Hub</h1>
          <p className="mt-1 text-sm text-muted">
            Agents, projects and Studio sessions will live here.
          </p>
        </header>
        <section className="px-8 py-6">
          <SystemPanel />
        </section>
      </main>
    </div>
  );
}

function Sidebar() {
  const projects = useAtomValue(projectsAtom);
  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex items-center gap-2 px-4 py-4">
        <span className="size-2.5 rounded-full bg-ember" aria-hidden />
        <span className="text-sm font-semibold tracking-wide">Hephaistos</span>
      </div>
      <h2 className="px-4 pt-2 pb-1 text-xs font-medium tracking-wider text-muted uppercase">
        Projects
      </h2>
      <div className="min-h-0 flex-1 overflow-y-auto px-2">
        {AsyncResult.isSuccess(projects) ? (
          <ProjectList projects={projects.value} />
        ) : (
          <SidebarNote>
            {AsyncResult.isFailure(projects) ? "The project list could not be read." : "Loading…"}
          </SidebarNote>
        )}
      </div>
    </aside>
  );
}

function ProjectList({ projects }: { readonly projects: ReadonlyArray<Project> }) {
  if (projects.length === 0) return <SidebarNote>No projects yet.</SidebarNote>;
  return (
    <ul>
      {projects.map((project) => (
        <li
          key={project.id}
          className="truncate rounded-md px-2 py-1.5 text-sm"
          title={project.folder}
        >
          {project.name}
        </li>
      ))}
    </ul>
  );
}

function SidebarNote({ children }: { readonly children: ReactNode }) {
  return <p className="px-2 py-1.5 text-sm text-muted">{children}</p>;
}

function SystemPanel() {
  const appInfo = useAtomValue(appInfoAtom);
  return (
    <div className="max-w-2xl rounded-lg border border-line bg-panel">
      <h2 className="border-b border-line px-4 py-3 text-sm font-medium">System</h2>
      {AsyncResult.isSuccess(appInfo) ? (
        <SystemRows info={appInfo.value} />
      ) : (
        <p className="px-4 py-3 text-sm text-muted">
          {AsyncResult.isFailure(appInfo) ? "The server did not answer." : "Loading…"}
        </p>
      )}
    </div>
  );
}

function SystemRows({ info }: { readonly info: AppInfo }) {
  const rows: ReadonlyArray<readonly [label: string, value: string]> = [
    ["Hephaistos", info.appVersion],
    ["Electron", info.electronVersion],
    ["Chromium", info.chromeVersion],
    ["Node.js", info.nodeVersion],
    ["SQLite", info.sqliteVersion],
    ["Data folder", info.dataDirectory],
    ["Database", info.databasePath],
  ];
  return (
    <dl className="divide-y divide-line">
      {rows.map(([label, value]) => (
        <div key={label} className="flex gap-4 px-4 py-2.5 text-sm">
          <dt className="w-28 shrink-0 text-muted">{label}</dt>
          <dd className="min-w-0 font-mono text-[13px] break-all">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
