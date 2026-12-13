import { Autocomplete } from "@base-ui/react/autocomplete";
import { Dialog } from "@base-ui/react/dialog";
import type { Project, ProjectId } from "@hephaistos/contracts";
import {
  ArrowLeft,
  Boxes,
  Calculator,
  ChartNoAxesColumn,
  ChevronRight,
  FolderOpen,
  Gamepad2,
  MessagesSquare,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";

import { estimateUsd, minimumRobux, parseRobux, rates } from "./devEx.ts";
import type { ProjectView } from "./drafts.ts";
import { ProjectMark } from "./ProjectMark.tsx";
import { Backdrop } from "./ui/backdrop.tsx";

interface Command {
  project?: Project;
  current?: boolean;
  label: string;
  icon: ReactNode;
  keywords?: string;
  shortcut?: string;
  estimate?: string | undefined;
  run: () => void;
}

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
  const [page, setPage] = useState<"search" | "devex">("search");
  const [query, setQuery] = useState("");
  const amount = parseRobux(query);
  const [previousFocus] = useState(() => document.activeElement);
  const back = () => setPage("search");

  const navigation: Command[] = [
    {
      label: "Settings",
      icon: <Settings size={16} />,
      keywords: "preferences appearance providers",
      shortcut: "Ctrl ,",
      run: () => navigate("settings"),
    },
    {
      label: "Usage",
      icon: <ChartNoAxesColumn size={16} />,
      keywords: "cost tokens limits",
      shortcut: "Ctrl Shift U",
      run: () => navigate("usage"),
    },
    {
      label: "Switch project",
      icon: <FolderOpen size={16} />,
      keywords: "projects open",
      shortcut: "Ctrl P",
      run: () => navigate("projects"),
    },
  ];
  if (create)
    navigation.push({
      label: "New project",
      icon: <Plus size={16} />,
      shortcut: "Ctrl N",
      run: create,
    });
  const groups: CommandGroup[] = [
    {
      label: "Tools",
      items: [
        {
          label: "DevEx calculator",
          icon: <Calculator size={16} />,
          keywords: "developer exchange earned robux to usd dollars cash out convert currency",
          estimate: amount === undefined ? undefined : estimateUsd(amount, rates[0]),
          run: () => setPage("devex"),
        },
      ],
    },
    { label: "Navigation", items: navigation },
  ];
  if (active)
    groups.push({
      label: "Current project",
      items: [
        {
          label: "Agents",
          icon: <MessagesSquare size={16} />,
          keywords: "threads chat",
          current: active.view === "agents",
          run: () => active.switchView("agents"),
        },
        {
          label: "Assets",
          icon: <Boxes size={16} />,
          keywords: "catalog",
          current: active.view === "assets",
          run: () => active.switchView("assets"),
        },
        {
          label: "My Game",
          icon: <Gamepad2 size={16} />,
          current: active.view === "game",
          run: () => active.switchView("game"),
        },
        { label: "Project settings", icon: <SlidersHorizontal size={16} />, run: active.settings },
      ],
    });
  if (projects.length) {
    const matches = query.trim() ? projects : projects.slice(-5);
    groups.push({
      label: "Projects",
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
      onOpenChange={(next, details) => {
        if (next) return;
        if (page === "devex" && details.reason === "escape-key") {
          details.cancel();
          back();
        } else dismiss();
      }}
    >
      <Dialog.Portal>
        <Backdrop />
        <Dialog.Popup
          initialFocus={false}
          finalFocus={() => previousFocus instanceof HTMLElement && previousFocus}
          className="modal top-[18vh] w-xl translate-y-0 max-h-[76vh]"
        >
          {page === "devex" ? (
            <CalculatorView initial={amount ?? minimumRobux} back={back} />
          ) : (
            <Autocomplete.Root
              items={groups}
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
                if (item.estimate) return true;
                const terms = `${item.label} ${item.keywords ?? ""}`.toLowerCase();
                return text
                  .trim()
                  .toLowerCase()
                  .split(/\s+/)
                  .every((word) => terms.includes(word));
              }}
            >
              <Dialog.Title className="sr-only">Command palette</Dialog.Title>
              <div className="flex items-center gap-3 border-b border-line px-4 py-3">
                <Search size={18} className="text-muted" />
                <Autocomplete.Input
                  autoFocus
                  aria-label="Search commands"
                  placeholder="Search commands and projects, or enter Robux…"
                  className="border-0 bg-transparent p-0 focus:outline-none"
                />
                <Dialog.Close className="icon" aria-label="Close">
                  <X size={16} />
                </Dialog.Close>
              </div>
              <Autocomplete.Empty className="p-8 text-center text-muted empty:hidden">
                No matching commands.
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
                          onClick={item.run}
                          className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 outline-none data-highlighted:bg-raised data-highlighted:text-raised-ink"
                        >
                          {item.icon}
                          <span className="truncate">{item.label}</span>
                          {item.current ? (
                            <span className="ml-auto text-xs text-ember">Current</span>
                          ) : item.estimate ? (
                            <span className="ml-auto text-muted">
                              Standard rate ·{" "}
                              <strong className="text-ink tabular-nums">{item.estimate} USD</strong>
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
                <kbd>↑ ↓</kbd> Navigate <kbd>Enter</kbd> Open <kbd>Esc</kbd> Close
              </div>
            </Autocomplete.Root>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function CalculatorView({ initial, back }: { initial: number; back: () => void }) {
  const note = useId();
  const [input, setInput] = useState(initial.toLocaleString("en-US"));
  const [rate, setRate] = useState<(typeof rates)[number]>(rates[0]);
  const amount = parseRobux(input);
  const invalid = amount === undefined && input.trim() !== "";
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  return (
    <>
      <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
        <button
          className="icon"
          aria-label="Back to commands"
          title="Back to commands (Esc)"
          onClick={back}
        >
          <ArrowLeft size={16} />
        </button>
        <Dialog.Title className="font-semibold">DevEx calculator</Dialog.Title>
        <Dialog.Close className="icon ml-auto" aria-label="Close">
          <X size={16} />
        </Dialog.Close>
      </div>
      <div className="space-y-5 p-5">
        <div className="grid grid-cols-2 gap-5">
          <label className="font-medium">
            Earned Robux
            <input
              ref={field}
              inputMode="numeric"
              value={input}
              placeholder="30,000"
              aria-invalid={invalid}
              aria-describedby={note}
              onChange={(event) => setInput(event.target.value)}
              className="text-lg tabular-nums"
            />
          </label>
          <div className="flex flex-col gap-2 font-medium">
            Estimated USD
            <output
              aria-label="Estimated USD"
              className="py-2 text-xl font-semibold tabular-nums wrap-anywhere"
            >
              {amount === undefined ? "—" : estimateUsd(amount, rate)}
            </output>
          </div>
        </div>
        <p id={note} className={invalid ? "text-sm text-danger" : "text-xs text-muted"}>
          {invalid
            ? "Enter a whole number, such as 30,000."
            : amount !== undefined && amount < minimumRobux
              ? `${(minimumRobux - amount).toLocaleString("en-US")} more Earned Robux to reach the 30,000 minimum.`
              : "The minimum to cash out is 30,000 Earned Robux."}
        </p>
        <fieldset className="space-y-1">
          <legend className="mb-2 text-xs font-medium text-muted">
            Exchange rate per Earned Robux
          </legend>
          {rates.map((option) => (
            <label
              key={option.tenThousandthsUsd}
              className="flex cursor-pointer items-center gap-3 rounded-lg border border-transparent px-3 py-2.5 text-[13px] hover:bg-raised has-checked:border-ember/40 has-checked:bg-ember/10"
            >
              <input
                type="radio"
                name="devex-rate"
                className="mt-0 size-4 flex-none accent-ember"
                checked={rate === option}
                onChange={() => setRate(option)}
              />
              {option.label}
              <span className="ml-auto font-medium tabular-nums">
                ${(option.tenThousandthsUsd / 10000).toFixed(4)}
              </span>
            </label>
          ))}
        </fieldset>
      </div>
    </>
  );
}
