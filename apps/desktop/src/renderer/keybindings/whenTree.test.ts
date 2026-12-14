import { assert, it } from "@effect/vitest";
import { parseWhen, printWhen, type WhenNode } from "./rules.ts";
import {
  addChild,
  buildWhenExpressionGroup,
  conditionParts,
  flattenWhenChildren,
  setConditionIdentifier,
  setConditionNegated,
  updateChild,
} from "./whenTree.ts";
function parse(text: string) {
  const node = parseWhen(text);
  assert.isNotNull(node);
  return node;
}
function expectExpression(node: WhenNode | undefined, text: string) {
  assert.equal(printWhen(node), text);
  assert.deepEqual(parse(text), node);
}
it("flattens like operators and switches a group without losing children", () => {
  const children = flattenWhenChildren(parse("a && b && !c"), "and");
  assert.deepEqual(children.map(printWhen), ["a", "b", "!c"]);
  expectExpression(buildWhenExpressionGroup(children, "and"), "a && b && !c");
  expectExpression(buildWhenExpressionGroup(children, "or"), "a || b || !c");
  expectExpression(updateChild(children, "and", 1, undefined), "a && !c");
  assert.isUndefined(updateChild([parse("a")], "and", 0, undefined));
});
it("toggles negation on conditions and groups", () => {
  for (const text of ["a", "a || b"]) {
    const negated = setConditionNegated(parse(text), true);
    expectExpression(negated, text === "a" ? "!a" : "!(a || b)");
    expectExpression(setConditionNegated(negated, false), text);
  }
  const renamed = setConditionIdentifier(parse("!a"), "b");
  assert.deepEqual(conditionParts(renamed), { identifier: "b", negated: true });
  expectExpression(renamed, "!b");
});
it("adds nested groups with the opposite operator", () => {
  const first = addChild(undefined, "and", "condition");
  expectExpression(
    addChild(first, "and", "group"),
    "projectOpen && (projectOpen || composerFocus)",
  );
  expectExpression(addChild(first, "or", "group"), "projectOpen || projectOpen && composerFocus");
});
