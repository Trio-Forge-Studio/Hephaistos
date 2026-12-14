// Adapted from t3code, Copyright (c) 2026 T3 Tools Inc. (MIT). See THIRD_PARTY_NOTICES.md.
import { Menu } from "@base-ui/react/menu";
import { Ellipsis, Plus, RotateCcw } from "lucide-react";
import { useRef, useState, type Ref } from "react";
import { Select } from "../ui/select.tsx";
import { commandIds, commands, type CommandId } from "./commands.ts";
import { buildRows, groupRows, conflictLabels, editBindings, type BindingRow } from "./rows.ts";
import { shortcutFromEvent, shortcutParts, type Shortcut, type WhenNode } from "./rules.ts";
import {
  isMac,
  resetAllBindings,
  setBindings,
  useKeybindingsSaveError,
  useOverrides,
} from "./store.ts";
import { Warning, WhenBuilder } from "./WhenBuilder.tsx";

const options = commandIds
  .map((value) => ({ value, label: commands[value].label }))
  .toSorted((a, b) => a.label.localeCompare(b.label));

function Recorder({
  shortcut,
  label,
  onRecord,
  ref,
}: {
  shortcut: Shortcut | undefined;
  label: string;
  onRecord: (shortcut: Shortcut) => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  const [recording, setRecording] = useState(false);
  const parts = shortcut && shortcutParts(shortcut, isMac);
  return (
    <button
      ref={ref}
      className="flex min-w-0 flex-wrap items-center justify-end gap-y-1 rounded-md p-1 text-[13px] hover:bg-raised aria-pressed:bg-selection aria-pressed:text-selection-ink"
      data-keybinding-capture={recording ? "" : undefined}
      aria-pressed={recording}
      aria-label={recording ? "Press shortcut…" : label + ", " + (parts?.join(" ") ?? "Unassigned")}
      onClick={(event) => {
        event.currentTarget.focus();
        setRecording(true);
      }}
      onBlur={() => setRecording(false)}
      onKeyDown={(event) => {
        if (!recording) return;
        event.preventDefault();
        event.stopPropagation();
        if (
          event.key === "Escape" &&
          !event.ctrlKey &&
          !event.altKey &&
          !event.shiftKey &&
          !event.metaKey
        ) {
          setRecording(false);
          return;
        }
        const next = shortcutFromEvent(event.nativeEvent, isMac);
        if (!next) return;
        setRecording(false);
        onRecord(next);
      }}
    >
      <span role="status" className={recording ? "" : "sr-only"}>
        {recording ? "Press shortcut…" : ""}
      </span>
      {!recording &&
        (parts ? (
          parts.map((part) => (
            <kbd key={part} className="max-w-full truncate bg-panel py-0.5">
              {part}
            </kbd>
          ))
        ) : (
          <span className="text-muted">Unassigned</span>
        ))}
    </button>
  );
}
function Conflict({ labels }: { labels: readonly string[] }) {
  return labels.length ? <Warning message={"Also bound to: " + labels.join(", ")} /> : null;
}
const itemClass =
  "row cursor-pointer text-sm outline-none data-highlighted:bg-raised data-highlighted:text-ink data-disabled:cursor-default data-disabled:opacity-50";
function ShortcutRow({
  row,
  onEditing,
}: {
  row: BindingRow;
  onEditing: (row: BindingRow | undefined) => void;
}) {
  const overrides = useOverrides();
  const { command, index, shortcut, when } = row;
  const { label } = commands[command];
  const recorder = useRef<HTMLButtonElement>(null);
  function save(key: Shortcut, condition: WhenNode | undefined) {
    const value = { shortcut: key, when: condition };
    setBindings(
      command,
      editBindings(
        overrides,
        command,
        shortcut ? { type: "replace", index, value } : { type: "append", value },
        isMac,
      ),
    );
  }
  return (
    <li className="flex items-center gap-2 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <strong>{label}</strong>
          {row.custom && (
            <span className="rounded border border-ember/25 bg-ember/10 px-1.5 text-[11px] font-medium text-ember">
              Custom
            </span>
          )}
        </div>
        {shortcut && (
          <WhenBuilder
            value={when}
            onOpenChange={(open) => onEditing(open ? row : undefined)}
            onChange={(next) => save(shortcut, next)}
          />
        )}
      </div>
      <Conflict labels={row.conflicts} />
      <div className="flex max-w-[43%]">
        <Recorder
          ref={recorder}
          shortcut={shortcut}
          label={label}
          onRecord={(next) => save(next, when)}
        />
      </div>
      <Menu.Root>
        <Menu.Trigger className="icon" aria-label={"Shortcut actions for " + label}>
          <Ellipsis size={16} />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner align="end" sideOffset={5} className="z-50">
            <Menu.Popup
              className="dropdown-glass min-w-44 rounded-lg p-1"
              finalFocus={() =>
                recorder.current?.hasAttribute("data-keybinding-capture") ? recorder.current : true
              }
            >
              <Menu.Item className={itemClass} onClick={() => recorder.current?.click()}>
                Change shortcut
              </Menu.Item>
              <Menu.Item
                className={itemClass}
                disabled={!shortcut}
                onClick={() =>
                  setBindings(
                    command,
                    editBindings(overrides, command, { type: "remove", index }, isMac),
                  )
                }
              >
                Remove shortcut
              </Menu.Item>
              <Menu.Item
                className={itemClass}
                disabled={!overrides[command]}
                onClick={() => setBindings(command, undefined)}
              >
                Reset to default
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </li>
  );
}

function Draft({ rows, close }: { rows: readonly BindingRow[]; close: () => void }) {
  const overrides = useOverrides();
  const [command, setCommand] = useState<CommandId>("commandPalette.toggle");
  const [shortcut, setShortcut] = useState<Shortcut>();
  const [when, setWhen] = useState<WhenNode>();
  const value = shortcut && { shortcut, when };
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-panel/40 p-3">
      <div className="min-w-0 flex-1 basis-52">
        <Select label="Command" items={options} value={command} onValueChange={setCommand} />
        <WhenBuilder value={when} onChange={setWhen} />
      </div>
      {value && <Conflict labels={conflictLabels(rows, command, value)} />}
      <Recorder shortcut={shortcut} label="New shortcut" onRecord={setShortcut} />
      <button
        className="primary px-3 py-1 text-[13px]"
        disabled={!value}
        onClick={() => {
          if (!value) return;
          setBindings(command, editBindings(overrides, command, { type: "append", value }, isMac));
          close();
        }}
      >
        Save
      </button>
      <button className="secondary" onClick={close}>
        Cancel
      </button>
    </div>
  );
}

export function KeyboardSettings() {
  const overrides = useOverrides();
  const error = useKeybindingsSaveError();
  const [search, setSearch] = useState("");
  const [action, setAction] = useState<"add" | "reset">();
  const rows = buildRows(overrides, isMac);
  const [editing, setEditing] = useState<BindingRow>();
  const groups = groupRows(rows, search, isMac, editing);
  const close = () => setAction(undefined);
  return (
    <div className="pref-content space-y-5 !py-5">
      {error && (
        <p role="alert" className="text-danger">
          Shortcut changes apply only to this session. Free up local storage to save them.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          className="basis-48 py-1.5"
          placeholder="Search shortcuts"
          aria-label="Search shortcuts"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <button className="secondary" disabled={!!action} onClick={() => setAction("add")}>
          <Plus size={14} />
          Add shortcut
        </button>
        <button
          className="secondary"
          disabled={!!action || !Object.keys(overrides).length}
          onClick={() => setAction("reset")}
        >
          <RotateCcw size={13} />
          Reset all
        </button>
      </div>
      {action === "reset" && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line p-3">
          <span className="mr-auto">Reset all shortcuts to their defaults?</span>
          <button
            className="secondary text-danger"
            onClick={() => {
              resetAllBindings();
              close();
            }}
          >
            Confirm reset
          </button>
          <button className="secondary" onClick={close}>
            Cancel
          </button>
        </div>
      )}
      {action === "add" && <Draft rows={rows} close={close} />}
      {!groups.size && <p className="text-muted">No matching shortcuts.</p>}
      {Array.from(groups, ([group, items]) => (
        <section key={group}>
          <h3 className="mb-2">{group}</h3>
          <ul className="divide-y divide-line rounded-xl border border-line bg-panel/40">
            {items.map((row) => (
              <ShortcutRow key={row.command + ":" + row.index} row={row} onEditing={setEditing} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
