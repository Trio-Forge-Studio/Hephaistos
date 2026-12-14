// Adapted from t3code, Copyright (c) 2026 T3 Tools Inc. (MIT). See THIRD_PARTY_NOTICES.md.
import { commandIds, commands, type CommandId } from "./commands.ts";
import {
  chordId,
  parseShortcut,
  parseWhen,
  printShortcut,
  printWhen,
  shortcutParts,
  type Binding,
  type Overrides,
  type Shortcut,
  type WhenNode,
} from "./rules.ts";

export interface Assignment {
  readonly shortcut: Shortcut;
  readonly when: WhenNode | undefined;
}
interface Row {
  readonly command: CommandId;
  readonly index: number;
  readonly custom: boolean;
  readonly conflicts: readonly string[];
}
export type BindingRow = Row &
  (
    | (Assignment & { readonly binding: Binding })
    | { readonly shortcut: undefined; readonly when: undefined; readonly binding: undefined }
  );

function assignments(bindings: readonly Binding[], isMac: boolean): Assignment[] {
  return bindings.flatMap(({ key, when }) => {
    const shortcut = parseShortcut(key, isMac);
    const node = when === undefined ? undefined : parseWhen(when);
    return shortcut && node !== null ? [{ shortcut, when: node }] : [];
  });
}
function canonical({ shortcut, when }: Assignment): Binding {
  const key = printShortcut(shortcut);
  return when ? { key, when: printWhen(when) } : { key };
}
function same(a: Binding, b: Binding | undefined) {
  return a.key === b?.key && a.when === b.when;
}
type Edit =
  | { type: "append"; value: Assignment }
  | { type: "replace"; index: number; value: Assignment }
  | { type: "remove"; index: number };
export function editBindings(overrides: Overrides, command: CommandId, edit: Edit, isMac: boolean) {
  const defaults = assignments(commands[command].defaults, isMac).map(canonical);
  const current = overrides[command];
  const next = current ? assignments(current, isMac).map(canonical) : defaults.slice();
  switch (edit.type) {
    case "append":
      next.push(canonical(edit.value));
      break;
    case "replace":
      next[edit.index] = canonical(edit.value);
      break;
    case "remove":
      next.splice(edit.index, 1);
      break;
  }
  return next.length === defaults.length && next.every((b, i) => same(b, defaults[i]))
    ? undefined
    : next;
}
export function conflictLabels(rows: readonly BindingRow[], command: CommandId, value: Assignment) {
  const when = printWhen(value.when);
  if (when === "false") return [];
  const labels = new Set<string>();
  for (const other of rows) {
    if (
      other.command === command ||
      !other.shortcut ||
      chordId(other.shortcut) !== chordId(value.shortcut)
    )
      continue;
    const candidate = printWhen(other.when);
    if (
      candidate !== "false" &&
      (!when || !candidate || when === "true" || candidate === "true" || when === candidate)
    )
      labels.add(commands[other.command].label);
  }
  return [...labels].toSorted();
}
export function buildRows(overrides: Overrides, isMac: boolean): BindingRow[] {
  const rows: BindingRow[] = [];
  for (const command of commandIds) {
    const defaults = assignments(commands[command].defaults, isMac);
    const current = overrides[command];
    const effective = current ? assignments(current, isMac) : defaults;
    if (!effective.length)
      rows.push({
        command,
        index: 0,
        binding: undefined,
        shortcut: undefined,
        when: undefined,
        custom: defaults.length > 0,
        conflicts: [],
      });
    effective.forEach((value, index) => {
      const binding = canonical(value);
      rows.push({
        command,
        index,
        ...value,
        binding,
        custom: !defaults.some((d) => same(binding, canonical(d))),
        conflicts: [],
      });
    });
  }
  return rows.map((row) =>
    row.shortcut ? Object.assign(row, { conflicts: conflictLabels(rows, row.command, row) }) : row,
  );
}
export function groupRows(
  rows: readonly BindingRow[],
  search: string,
  isMac: boolean,
  editing?: Pick<BindingRow, "command" | "index">,
) {
  const query = search.trim().toLowerCase();
  const matches = rows.filter((row) => {
    if (editing?.command === row.command && editing.index === row.index) return true;
    const parts = row.shortcut ? shortcutParts(row.shortcut, isMac) : ["Unassigned"];
    return [
      commands[row.command].label,
      row.command,
      parts.join(" "),
      parts.join("+"),
      row.binding?.when ?? "Always",
      row.custom ? "custom" : "",
    ].some((field) => field.toLowerCase().includes(query));
  });
  return Map.groupBy(matches, (row) => commands[row.command].group);
}
