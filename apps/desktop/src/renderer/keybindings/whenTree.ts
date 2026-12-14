// Adapted from t3code, Copyright (c) 2026 T3 Tools Inc. (MIT). See THIRD_PARTY_NOTICES.md.
import type { WhenNode } from "./rules.ts";

export type Operator = "and" | "or";
export function flattenWhenChildren(node: WhenNode, operator: Operator): WhenNode[] {
  if (node.type !== operator) return [node];
  return [
    ...flattenWhenChildren(node.left, operator),
    ...flattenWhenChildren(node.right, operator),
  ];
}
export function buildWhenExpressionGroup(
  children: readonly WhenNode[],
  operator: Operator,
): WhenNode | undefined {
  const first = children[0];
  return (
    first &&
    children.slice(1).reduce<WhenNode>((left, right) => ({ type: operator, left, right }), first)
  );
}
export function conditionParts(node: WhenNode) {
  const inner = node.type === "not" ? node.node : node;
  return inner.type === "identifier"
    ? { identifier: inner.name, negated: node.type === "not" }
    : null;
}
export function setConditionNegated(node: WhenNode, negated: boolean): WhenNode {
  if (node.type === "not") return negated ? node : node.node;
  return negated ? { type: "not", node } : node;
}
export function setConditionIdentifier(node: WhenNode, name: string): WhenNode {
  const parts = conditionParts(node);
  return parts ? setConditionNegated({ type: "identifier", name }, parts.negated) : node;
}
export function addChild(
  node: WhenNode | undefined,
  operator: Operator,
  kind: "condition" | "group",
): WhenNode {
  const condition: WhenNode = { type: "identifier", name: "projectOpen" };
  const right: WhenNode =
    kind === "condition"
      ? condition
      : {
          type: operator === "and" ? "or" : "and",
          left: condition,
          right: { type: "identifier", name: "composerFocus" },
        };
  return node ? { type: operator, left: node, right } : right;
}
export function updateChild(
  children: readonly WhenNode[],
  operator: Operator,
  index: number,
  value: WhenNode | undefined,
) {
  const next = children.slice();
  if (value) next[index] = value;
  else next.splice(index, 1);
  return buildWhenExpressionGroup(next, operator);
}
