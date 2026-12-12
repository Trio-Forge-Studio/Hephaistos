const textProperties = new Set(["Text", "PlaceholderText", "ActionText", "ObjectText"]);
const wrappers = new Set([
  "JSXExpressionContainer",
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
]);
const functions = new Set(["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"]);
const hasLetter = (value) => /\p{L}/u.test(value);

function isTextProperty(node) {
  if (node.type !== "MemberExpression") return false;
  return node.computed
    ? node.property.type === "Literal" && textProperties.has(node.property.value)
    : node.property.type === "Identifier" && textProperties.has(node.property.name);
}

const noRawText = {
  meta: {
    type: "problem",
    schema: [],
    messages: { raw: "Player-facing text must go through text() from shared/text." },
  },
  create(context) {
    const { visitorKeys } = context.sourceCode;

    function returned(node) {
      if (!node || functions.has(node.type)) return;
      if (node.type === "ReturnStatement") {
        value(node.argument);
        return;
      }
      for (const key of visitorKeys[node.type] ?? []) {
        const child = node[key];
        if (Array.isArray(child)) child.forEach(returned);
        else if (child && typeof child.type === "string") returned(child);
      }
    }

    function value(node) {
      if (!node) return;
      if (wrappers.has(node.type)) {
        value(node.expression);
        return;
      }
      switch (node.type) {
        case "Literal":
          if (typeof node.value === "string" && hasLetter(node.value))
            context.report({ node, messageId: "raw" });
          return;
        case "TemplateLiteral":
          if (node.quasis.some((quasi) => hasLetter(quasi.value.cooked ?? "")))
            context.report({ node, messageId: "raw" });
          node.expressions.forEach(value);
          return;
        case "ConditionalExpression":
          value(node.consequent);
          value(node.alternate);
          return;
        case "LogicalExpression":
          value(node.left);
          value(node.right);
          return;
        case "BinaryExpression":
          if (node.operator === "+") {
            value(node.left);
            value(node.right);
          }
          return;
        case "ArrowFunctionExpression":
        case "FunctionExpression":
          if (node.body.type === "BlockStatement") node.body.body.forEach(returned);
          else value(node.body);
          return;
        case "CallExpression":
          if (node.callee.type === "Identifier" && node.callee.name === "text") return;
          node.arguments.filter((argument) => functions.has(argument.type)).forEach(value);
          return;
      }
    }

    return {
      JSXAttribute(node) {
        if (node.name.type === "JSXIdentifier" && textProperties.has(node.name.name))
          value(node.value);
      },
      AssignmentExpression(node) {
        if (isTextProperty(node.left)) value(node.right);
      },
    };
  },
};

export default { meta: { name: "hephaistos" }, rules: { "no-raw-text": noRawText } };
