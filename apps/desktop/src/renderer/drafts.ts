import {
  ProjectId,
  Provider,
  type Thread,
  type ThreadId,
  type TurnInput,
  TurnOptions,
} from "@hephaistos/contracts";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import type { ProjectView } from "./projectViews.tsx";
import { readWorkspaceValue, workspaceValue } from "./workspaceStorage.ts";

import {
  addPanel,
  mosaic,
  panelIds,
  removePanel,
  replacePanel,
  splitPanel,
  type Layout,
} from "./mosaic.ts";

const DraftId = Schema.TemplateLiteral(["draft:", Schema.String]);
export type DraftId = typeof DraftId.Type;
export type DraftKey = ThreadId | DraftId;
export function isDraft(id: string): id is DraftId {
  return id.startsWith("draft:");
}
const Setup = Schema.Struct({ provider: Provider, settings: Schema.optionalKey(TurnOptions) });
export const projectView = Atom.family((_id: ProjectId | undefined) =>
  Atom.make<ProjectView>("agents").pipe(Atom.keepAlive),
);

const savedLayout: Schema.Codec<Layout> = Schema.Union([
  Schema.String,
  Schema.Struct({
    axis: Schema.Literals(["x", "y"]),
    first: Schema.suspend(() => savedLayout),
    second: Schema.suspend(() => savedLayout),
    ratio: Schema.Finite.check(Schema.isGreaterThan(0), Schema.isLessThan(1)),
  }),
]);
const Panels = Schema.Struct({
  layout: savedLayout,
  active: Schema.String,
  focused: Schema.Boolean,
  hiddenDrafts: Schema.Array(DraftId),
});
export type Panels = typeof Panels.Type;
const layoutKey = (id: ProjectId) => `mosaic-v1:${id}`;
export const projectPanels = Atom.family((id: ProjectId) =>
  workspaceValue(layoutKey(id), Panels, false).pipe(Atom.keepAlive),
);
export const draftSetup = Atom.family((id: DraftId) => workspaceValue(`setup-v1:${id}`, Setup));
export const turnSettings = Atom.family((id: ThreadId) =>
  workspaceValue(`turn-settings-v1:${id}`, TurnOptions),
);
export const draftMessage = Atom.family((id: DraftKey) =>
  workspaceValue(`prompt-v1:${id}`, Schema.String),
);

export function initialPanels(projectId: ProjectId, threads: readonly Thread[]): Panels {
  const saved = readWorkspaceValue(layoutKey(projectId), Panels);
  if (saved) {
    const known = new Set<string>(threads.map((thread) => thread.id));
    const belongs = (id: DraftId) =>
      id === `draft:${projectId}` || id.startsWith(`draft:${projectId}:`);
    const visible = new Set<string>();
    function restore(layout: Layout): Layout | undefined {
      if (typeof layout === "string") {
        if (visible.has(layout) || !(isDraft(layout) ? belongs(layout) : known.has(layout)))
          return undefined;
        visible.add(layout);
        return layout;
      }
      const first = restore(layout.first);
      const second = restore(layout.second);
      return first && second ? { ...layout, first, second } : (first ?? second);
    }
    const layout = restore(saved.layout);
    const hiddenDrafts = [...new Set(saved.hiddenDrafts)].filter(
      (id) => belongs(id) && !visible.has(id),
    );
    if (layout)
      return {
        layout,
        active: visible.has(saved.active) ? saved.active : panelIds(layout)[0]!,
        focused: saved.focused && visible.size > 1,
        hiddenDrafts,
      };
    if (hiddenDrafts.length)
      return {
        layout: hiddenDrafts[0]!,
        active: hiddenDrafts[0]!,
        focused: false,
        hiddenDrafts: hiddenDrafts.slice(1),
      };
  }
  const recent = threads
    .slice(-3)
    .toReversed()
    .map((thread) => thread.id);
  const active = recent[0] ?? `draft:${projectId}`;
  return {
    layout: mosaic(recent.length ? recent : [active]),
    active,
    focused: false,
    hiddenDrafts: [],
  };
}

export function openPanel(state: Panels, id: DraftKey, axis?: "x" | "y"): Panels {
  const ids = panelIds(state.layout);
  if (ids.includes(id)) return { ...state, active: id };
  return {
    layout: axis ? splitPanel(state.layout, state.active, id, axis) : addPanel(state.layout, id),
    active: id,
    focused: false,
    hiddenDrafts: state.hiddenDrafts.filter((draft) => draft !== id),
  };
}

export function hidePanel(state: Panels, id: string, keepDraft: boolean): Panels {
  const ids = panelIds(state.layout);
  const next = ids.find((key) => key !== id);
  if (!next) return state;
  return {
    layout: removePanel(state.layout, id),
    active: state.active === id ? next : state.active,
    focused: false,
    hiddenDrafts: keepDraft && isDraft(id) ? [...state.hiddenDrafts, id] : state.hiddenDrafts,
  };
}

/** The project a draft belongs to: `draft:<project>` or `draft:<project>:<id>`. */
export function draftProject(id: DraftId) {
  return ProjectId.make(id.slice("draft:".length).split(":")[0]!);
}

/**
 * Decides whether hiding a draft's panel keeps the draft in the drafts list.
 * A draft with text, or with dictated text still on the way, stays. Hiding
 * forgets the setup of any other draft.
 */
export function keepHiddenDraft(
  registry: AtomRegistry.AtomRegistry,
  id: DraftId,
  dictating: boolean,
) {
  const keep = dictating || !!registry.get(draftMessage(id));
  if (!keep) registry.set(draftSetup(id), undefined);
  return keep;
}

/** Lists a draft among the hidden drafts when neither a panel nor that list holds it. */
export function revealDraft(registry: AtomRegistry.AtomRegistry, id: DraftId) {
  const atom = projectPanels(draftProject(id));
  const state = registry.get(atom);
  if (!state || panelIds(state.layout).includes(id) || state.hiddenDrafts.includes(id)) return;
  registry.set(atom, { ...state, hiddenDrafts: [...state.hiddenDrafts, id] });
}

export function acceptStartedThread(
  registry: AtomRegistry.AtomRegistry,
  id: DraftId,
  thread: Thread,
  input: TurnInput,
) {
  const draft = draftMessage(id);
  if (registry.get(draft) === input.prompt) registry.set(draft, undefined);
  registry.set(turnSettings(thread.id), registry.get(draftSetup(id))?.settings);
  registry.set(draftSetup(id), undefined);
  const atom = projectPanels(thread.projectId);
  const state = registry.get(atom);
  if (!state) return;
  const alreadyOpen = panelIds(state.layout).includes(thread.id);
  registry.set(atom, {
    ...state,
    layout: alreadyOpen ? removePanel(state.layout, id) : replacePanel(state.layout, id, thread.id),
    active: state.active === id ? thread.id : state.active,
  });
}
