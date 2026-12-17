// Adapted from t3code, Copyright (c) 2026 T3 Tools Inc. (MIT). See THIRD_PARTY_NOTICES.md.
import { useMessages } from "../i18n/runtime.ts";
import { Menu } from "@base-ui/react/menu";
import { Ellipsis, Plus, RotateCcw } from "lucide-react";
import { useRef, useState, type Ref } from "react";
import { Select } from "../ui/select.tsx";
import { commandIds, type CommandId } from "./commands.ts";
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
  const t = useMessages().commands;
  const [recording, setRecording] = useState(false);
  const parts = shortcut && shortcutParts(shortcut, isMac, t.keys);
  return (
    <button
      ref={ref}
      className="flex min-w-0 flex-wrap items-center justify-end gap-y-1 rounded-md p-1 text-[13px] hover:bg-raised aria-pressed:bg-selection aria-pressed:text-selection-ink"
      data-keybinding-capture={recording ? "" : undefined}
      aria-pressed={recording}
      aria-label={recording ? t.record : label + ", " + (parts?.join(" ") ?? t.unassigned)}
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
        {recording ? t.record : ""}
      </span>
      {!recording &&
        (parts ? (
          parts.map((part) => (
            <kbd key={part} className="max-w-full truncate bg-panel py-0.5">
              {part}
            </kbd>
          ))
        ) : (
          <span className="text-muted">{t.unassigned}</span>
        ))}
    </button>
  );
}
function Conflict({ labels }: { labels: readonly string[] }) {
  const t = useMessages().commands;
  return labels.length ? <Warning message={t.conflict(labels)} /> : null;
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
  const t = useMessages().commands;
  const overrides = useOverrides();
  const { command, index, shortcut, when } = row;
  const label = t.labels[command];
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
              {t.custom}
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
        <Menu.Trigger className="icon" aria-label={t.actions(label)}>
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
                {t.change}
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
                {t.remove}
              </Menu.Item>
              <Menu.Item
                className={itemClass}
                disabled={!overrides[command]}
                onClick={() => setBindings(command, undefined)}
              >
                {t.reset}
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </li>
  );
}

function Draft({ rows, close }: { rows: readonly BindingRow[]; close: () => void }) {
  const { commands: t, tag } = useMessages();
  const overrides = useOverrides();
  const options = commandIds
    .map((value) => ({ value, label: t.labels[value] }))
    .toSorted((a, b) => a.label.localeCompare(b.label, tag));
  const [command, setCommand] = useState<CommandId>("commandPalette.toggle");
  const [shortcut, setShortcut] = useState<Shortcut>();
  const [when, setWhen] = useState<WhenNode>();
  const value = shortcut && { shortcut, when };
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-panel/40 p-3">
      <div className="min-w-0 flex-1 basis-52">
        <Select label={t.command} items={options} value={command} onValueChange={setCommand} />
        <WhenBuilder value={when} onChange={setWhen} />
      </div>
      {value && <Conflict labels={conflictLabels(rows, command, value, t)} />}
      <Recorder shortcut={shortcut} label={t.newShortcut} onRecord={setShortcut} />
      <button
        className="primary px-3 py-1 text-[13px]"
        disabled={!value}
        onClick={() => {
          if (!value) return;
          setBindings(command, editBindings(overrides, command, { type: "append", value }, isMac));
          close();
        }}
      >
        {t.save}
      </button>
      <button className="secondary" onClick={close}>
        {t.cancel}
      </button>
    </div>
  );
}

export function KeyboardSettings() {
  const t = useMessages().commands;
  const overrides = useOverrides();
  const error = useKeybindingsSaveError();
  const [search, setSearch] = useState("");
  const [action, setAction] = useState<"add" | "reset">();
  const rows = buildRows(overrides, isMac, t);
  const [editing, setEditing] = useState<BindingRow>();
  const groups = groupRows(rows, search, isMac, editing, t);
  const close = () => setAction(undefined);
  return (
    <div className="pref-content space-y-5 !py-5">
      {error && (
        <p role="alert" className="text-danger">
          {t.storageError}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          className="basis-48 py-1.5"
          placeholder={t.searchShortcuts}
          aria-label={t.searchShortcuts}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <button className="secondary" disabled={!!action} onClick={() => setAction("add")}>
          <Plus size={14} />
          {t.add}
        </button>
        <button
          className="secondary"
          disabled={!!action || !Object.keys(overrides).length}
          onClick={() => setAction("reset")}
        >
          <RotateCcw size={13} />
          {t.resetAll}
        </button>
      </div>
      {action === "reset" && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line p-3">
          <span className="mr-auto">{t.resetQuestion}</span>
          <button
            className="secondary text-danger"
            onClick={() => {
              resetAllBindings();
              close();
            }}
          >
            {t.confirm}
          </button>
          <button className="secondary" onClick={close}>
            {t.cancel}
          </button>
        </div>
      )}
      {action === "add" && <Draft rows={rows} close={close} />}
      {!groups.size && <p className="text-muted">{t.emptyShortcuts}</p>}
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
