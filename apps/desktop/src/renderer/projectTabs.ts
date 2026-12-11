import { ProjectId, type Project } from "@hephaistos/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const Session = Schema.Struct({
  open: Schema.Array(ProjectId),
  active: Schema.NullOr(ProjectId),
});
export type ProjectTabs = typeof Session.Type;

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Session));

export function restoreTabs(projects: readonly Project[], saved: string | null): ProjectTabs {
  const session = Option.getOrUndefined(decode(saved));
  if (!session) {
    const first = projects[0];
    return { open: first ? [first.id] : [], active: first?.id ?? null };
  }
  const known = new Set(projects.map((project) => project.id));
  const open = [...new Set(session.open)].filter((id) => known.has(id));
  return {
    open,
    active: session.active && open.includes(session.active) ? session.active : (open[0] ?? null),
  };
}

export function openTab(tabs: ProjectTabs, id: ProjectId): ProjectTabs {
  return { open: tabs.open.includes(id) ? tabs.open : [...tabs.open, id], active: id };
}

export function closeTab(tabs: ProjectTabs, id: ProjectId): ProjectTabs {
  const index = tabs.open.indexOf(id);
  const open = tabs.open.filter((tab) => tab !== id);
  return { open, active: tabs.active === id ? (open[index] ?? open.at(-1) ?? null) : tabs.active };
}
