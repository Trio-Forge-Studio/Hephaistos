import { useMessages } from "./i18n/runtime.ts";
import { Autocomplete } from "@base-ui/react/autocomplete";
import { Dialog } from "@base-ui/react/dialog";
import { useAtom } from "@effect/atom-react";
import type { Project, ProjectId } from "@rofoundry/contracts";
import {
  ArrowLeftRight,
  Calculator,
  ChartNoAxesColumn,
  ChevronRight,
  FolderOpen,
  Gauge,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { useShortcutLabels } from "./keybindings/store.ts";
import { parseCalculation } from "./calculator.ts";
import { CalculationResult } from "./CalculationResult.tsx";
import { performanceOverlayAtom } from "./PerformanceOverlay.tsx";
import { projectViews, type ProjectView } from "./projectViews.tsx";
import { ProjectMark } from "./ProjectMark.tsx";
import { Backdrop } from "./ui/backdrop.tsx";

type Command = {
  project?: Project;
  current?: boolean;
  label: string;
  icon: ReactNode;
  keywords?: string;
  shortcut?: string | undefined;
} & ({ example: string } | { run: () => void });

interface CommandGroup {
  label: string;
  items: Command[];
}

interface PaletteProps {
  projects: readonly Project[];
  open: (id: ProjectId) => void;
  dismiss: () => void;
  navigate: (page: "settings" | "usage" | "projects") => void;
  active:
    | {
        project: Project;
        view: ProjectView;
        switchView: (view: ProjectView) => void;
        settings: () => void;
      }
    | undefined;
  create: (() => void) | undefined;
}

export default function CommandPalette({
  projects,
  open,
  dismiss,
  navigate,
  active,
  create,
}: PaletteProps) {
  const {
    commands: t,
    projects: { views },
  } = useMessages();
  const [query, setQuery] = useState("");
  const [performanceOverlay, setPerformanceOverlay] = useAtom(performanceOverlayAtom);
  const calculation = parseCalculation(query);
  const [previousFocus] = useState(() => document.activeElement);
  const search = useRef<HTMLInputElement>(null);
  const copy = useRef<HTMLButtonElement>(null);
  const replace = (value: string) => {
    setQuery(value);
    search.current?.focus();
  };
  const example = (value: string) => {
    replace(value);
    requestAnimationFrame(() => search.current?.select());
  };
  const labels = useShortcutLabels();
  const navigation: Command[] = [
    {
      label: t.settings,
      icon: <Settings size={16} />,
      keywords: t.settingsTerms,
      shortcut: labels("settings.open").kbd,
      run: () => navigate("settings"),
    },
    {
      label: t.usage,
      icon: <ChartNoAxesColumn size={16} />,
      keywords: t.usageTerms,
      shortcut: labels("usage.open").kbd,
      run: () => navigate("usage"),
    },
    {
      label: t.switchProject,
      icon: <FolderOpen size={16} />,
      keywords: t.projectsTerms,
      shortcut: labels("projects.switch").kbd,
      run: () => navigate("projects"),
    },
  ];
  if (create)
    navigation.push({
      label: t.newProject,
      icon: <Plus size={16} />,
      shortcut: labels("project.new").kbd,
      run: create,
    });
  const groups: CommandGroup[] = [
    {
      label: t.tools,
      items: [
        {
          label: t.calculator,
          icon: <Calculator size={16} />,
          keywords: t.mathTerms,
          example: "(120 + 30) × 4",
        },
        {
          label: t.converter,
          icon: <ArrowLeftRight size={16} />,
          keywords: t.currencyTerms,
          example: "30000rbx to eur",
        },
        {
          label: performanceOverlay ? t.hidePerformance : t.showPerformance,
          icon: <Gauge size={16} />,
          keywords: t.performanceTerms,
          run: () => {
            setPerformanceOverlay(!performanceOverlay);
            dismiss();
          },
        },
      ],
    },
    { label: t.navigation, items: navigation },
  ];
  if (active)
    groups.push({
      label: t.currentProject,
      items: [
        ...projectViews.map(({ id, icon }) => ({
          label: views[id].label,
          keywords: views[id].keywords,
          icon,

          current: active.view === id,
          shortcut: labels(`view.${id}`).kbd,
          run: () => active.switchView(id),
        })),
        {
          label: t.projectSettings,
          icon: <SlidersHorizontal size={16} />,
          shortcut: labels("project.settings").kbd,
          run: active.settings,
        },
      ],
    });
  if (!calculation && projects.length) {
    const matches = query.trim() ? projects : projects.slice(-5);
    groups.push({
      label: t.projects,
      items: matches.toReversed().map((project) => ({
        project,
        current: project.id === active?.project.id,
        label: project.name,
        icon: <ProjectMark project={project} />,
        keywords: project.folder,
        run: () => open(project.id),
      })),
    });
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(next) => {
        if (!next) dismiss();
      }}
    >
      <Dialog.Portal>
        <Backdrop />
        <Dialog.Popup
          initialFocus={false}
          finalFocus={() => previousFocus instanceof HTMLElement && previousFocus}
          className="modal top-[18vh] w-xl translate-y-0 max-h-[76vh]"
        >
          <Autocomplete.Root
            items={calculation ? [] : groups}
            inline
            open
            autoHighlight="always"
            keepHighlight
            value={query}
            onValueChange={(value, details) => {
              if (details.reason !== "item-press") setQuery(value);
            }}
            itemToStringValue={(item) => item.label}
            filter={(item, text) => {
              const terms = `${item.label} ${item.keywords ?? ""}`.toLowerCase();
              return text
                .trim()
                .toLowerCase()
                .split(/\s+/)
                .every((word) => terms.includes(word));
            }}
          >
            <Dialog.Title className="sr-only">{t.palette}</Dialog.Title>
            <div className="flex items-center gap-3 border-b border-line px-4 py-3">
              <Search size={18} className="text-muted" />
              <Autocomplete.Input
                autoFocus
                ref={search}
                onKeyDown={(event) => {
                  if (calculation && event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    copy.current?.click();
                  }
                }}
                aria-label={t.search}
                placeholder={t.placeholder}
                className="border-0 bg-transparent p-0 focus:outline-none"
              />
              <Dialog.Close className="icon" aria-label={t.close}>
                <X size={16} />
              </Dialog.Close>
            </div>
            {calculation ? (
              <CalculationResult calculation={calculation} replace={replace} copy={copy} />
            ) : (
              <>
                <Autocomplete.Empty className="p-8 text-center text-muted empty:hidden">
                  {t.empty}
                </Autocomplete.Empty>
                <Autocomplete.List className="max-h-[55vh] overflow-y-auto p-2 empty:hidden">
                  {(group: CommandGroup) => (
                    <Autocomplete.Group key={group.label} items={group.items}>
                      <Autocomplete.GroupLabel className="px-3 py-2 text-xs font-medium text-muted">
                        {group.label}
                      </Autocomplete.GroupLabel>
                      <Autocomplete.Collection>
                        {(item: Command) => (
                          <Autocomplete.Item
                            key={item.project?.id ?? item.label}
                            title={item.project?.folder}
                            value={item}
                            onClick={"example" in item ? () => example(item.example) : item.run}
                            className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 outline-none data-highlighted:bg-raised data-highlighted:text-raised-ink"
                          >
                            {item.icon}
                            <span className="truncate">{item.label}</span>
                            {item.current ? (
                              <>
                                <span className="ml-auto text-xs text-ember">{t.current}</span>
                                {item.shortcut && <kbd>{item.shortcut}</kbd>}
                              </>
                            ) : "example" in item ? (
                              <span className="ml-auto font-mono text-xs text-muted">
                                {item.example}
                              </span>
                            ) : item.shortcut ? (
                              <kbd className="ml-auto">{item.shortcut}</kbd>
                            ) : (
                              <ChevronRight className="ml-auto opacity-60" size={14} />
                            )}
                          </Autocomplete.Item>
                        )}
                      </Autocomplete.Collection>
                    </Autocomplete.Group>
                  )}
                </Autocomplete.List>
                <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-2 text-xs text-muted">
                  <kbd>↑ ↓</kbd> {t.navigate} <kbd>{t.enter}</kbd> {t.open} <kbd>{t.esc}</kbd>{" "}
                  {t.close}
                </div>
              </>
            )}
          </Autocomplete.Root>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
