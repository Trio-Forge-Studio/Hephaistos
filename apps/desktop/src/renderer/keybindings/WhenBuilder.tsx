// Adapted from t3code, Copyright (c) 2026 T3 Tools Inc. (MIT). See THIRD_PARTY_NOTICES.md.
import { useMessages } from "../i18n/runtime.ts";
import { Popover } from "@base-ui/react/popover";
import { ChevronDown, Plus, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { Select } from "../ui/select.tsx";
import { Tooltip, TooltipTrigger, TooltipContent } from "../ui/tooltip.tsx";

import { parseWhen, printWhen, type WhenNode } from "./rules.ts";
import {
  addChild,
  buildWhenExpressionGroup,
  conditionParts,
  flattenWhenChildren,
  setConditionIdentifier,
  setConditionNegated,
  updateChild,
  type Operator,
} from "./whenTree.ts";

type Change = (node: WhenNode | undefined) => void;

export function Warning({ message }: { message: string }) {
  return (
    <Tooltip>
      <TooltipTrigger aria-label={message} className="icon text-warning">
        <TriangleAlert size={15} />
      </TooltipTrigger>
      <TooltipContent>{message}</TooltipContent>
    </Tooltip>
  );
}

function AddButtons({
  node,
  operator,
  onChange,
}: {
  node: WhenNode | undefined;
  operator: Operator;
  onChange: Change;
}) {
  const t = useMessages().commands;
  return (
    <>
      {(["condition", "group"] as const).map((kind) => (
        <button
          key={kind}
          className="toolbar gap-1 px-2"
          onClick={() => onChange(addChild(node, operator, kind))}
        >
          <Plus size={13} />
          {kind === "condition" ? t.condition : t.group}
        </button>
      ))}
    </>
  );
}

function NodeEditor({
  node,
  onChange,
  depth = 0,
}: {
  node: WhenNode;
  onChange: Change;
  depth?: number;
}) {
  const t = useMessages().commands;
  const variables = Object.entries({ ...t.context, true: t.always, false: t.never }).map(
    ([value, description]) => ({ value, label: <span title={description}>{value}</span> }),
  );
  const operators = [
    { value: "and", label: t.and },
    { value: "or", label: t.or },
  ] satisfies { value: Operator; label: string }[];

  const parts = conditionParts(node);
  const negated = node.type === "not";
  const toggle = (
    <button
      className="toolbar border border-line aria-pressed:bg-selection aria-pressed:text-selection-ink"
      aria-pressed={negated}
      onClick={() => onChange(setConditionNegated(node, !negated))}
    >
      {t.not}
    </button>
  );
  const remove = (
    <button
      className="icon ml-auto"
      aria-label={parts ? t.removeCondition : t.removeGroup}
      onClick={() => onChange(undefined)}
    >
      <X size={15} />
    </button>
  );
  if (parts) {
    const value = parts.identifier;
    const known = variables.some((item) => item.value === value);
    return (
      <div className="flex items-center gap-2">
        {toggle}
        <Select
          label={t.variable}
          value={value}
          items={known ? variables : [{ value, label: <span>{value}</span> }, ...variables]}
          onValueChange={(name) => onChange(setConditionIdentifier(node, name))}
        />
        {!known && <Warning message={t.unknown} />}
        {remove}
      </div>
    );
  }
  const group = negated ? node.node : node;
  if (group.type === "not")
    return (
      <div className="space-y-2">
        <div className="flex items-center">
          {toggle}
          {remove}
        </div>
        <NodeEditor
          node={group}
          depth={depth + 1}
          onChange={(next) => onChange(next && { type: "not", node: next })}
        />
      </div>
    );
  if (group.type === "identifier") return null;
  const operator = group.type;
  const children = flattenWhenChildren(group, operator);
  const occurrences = new Map<string, number>();
  const change: Change = (next) => onChange(next && negated ? { type: "not", node: next } : next);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1">
        {toggle}
        <Select
          label={t.operator}
          value={operator}
          items={operators}
          onValueChange={(next) => change(buildWhenExpressionGroup(children, next))}
        />
        <AddButtons node={group} operator={operator} onChange={change} />
        {remove}
      </div>
      <div
        className={
          depth < 5 ? "ml-2 space-y-2 border-l border-line pl-3" : "space-y-2 border-l border-line"
        }
      >
        {children.map((child, index) => {
          const name = printWhen(child);
          const occurrence = occurrences.get(name) ?? 0;
          occurrences.set(name, occurrence + 1);
          return (
            <NodeEditor
              key={name + ":" + occurrence}
              node={child}
              depth={depth + 1}
              onChange={(next) => change(updateChild(children, operator, index, next))}
            />
          );
        })}
      </div>
    </div>
  );
}
function Editor({ value, onChange }: { value: WhenNode | undefined; onChange: Change }) {
  const t = useMessages().commands;
  const [draft, setDraft] = useState(printWhen(value));
  const parsed = draft.trim() ? parseWhen(draft) : undefined;
  function edit(text: string) {
    setDraft(text);
    const next = text.trim() ? parseWhen(text) : undefined;
    if (next !== null) onChange(next);
  }
  const change: Change = (next) => edit(printWhen(next));
  return (
    <>
      <div className="flex flex-wrap items-center gap-1">
        <Popover.Title className="mr-auto font-semibold">{t.when}</Popover.Title>
        <div className="flex" inert={parsed === null}>
          <AddButtons node={value} operator="and" onChange={change} />
        </div>
      </div>
      <input
        className="w-full font-mono text-xs"
        aria-label={t.expression}
        aria-invalid={parsed === null}
        placeholder={t.always}
        value={draft}
        onChange={(event) => edit(event.target.value)}
      />
      {parsed === null && (
        <p role="alert" className="text-xs text-danger">
          {t.syntax}
        </p>
      )}
      <div inert={parsed === null} className="inert:opacity-50">
        {value ? (
          <NodeEditor node={value} onChange={change} />
        ) : (
          <span className="text-muted">{t.always}</span>
        )}
      </div>
    </>
  );
}
export function WhenBuilder({
  onOpenChange,
  value,
  onChange,
}: {
  value: WhenNode | undefined;
  onChange: Change;
  onOpenChange?: (open: boolean) => void;
}) {
  const t = useMessages().commands;
  const text = printWhen(value) || t.always;
  return (
    <Popover.Root onOpenChange={onOpenChange}>
      <div className="mt-1 flex min-w-0 items-center gap-2 text-xs text-muted">
        {t.when}
        <Popover.Trigger
          title={text}
          aria-label={t.whenLabel(text)}
          className="flex min-w-0 items-center gap-1 rounded-md border border-line bg-panel/60 px-1.5 py-0.5 font-mono hover:bg-raised hover:text-ink"
        >
          <span className="truncate">{text}</span>
          <ChevronDown size={12} className="shrink-0" />
        </Popover.Trigger>
      </div>
      <Popover.Portal>
        <Popover.Positioner align="start" sideOffset={6} className="z-50">
          <Popover.Popup className="dropdown-glass max-h-(--available-height) w-md max-w-(--available-width) space-y-3 overflow-y-auto rounded-xl p-3 text-sm">
            <Editor value={value} onChange={onChange} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
