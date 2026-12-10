const textProperties = new Set(["Text", "PlaceholderText", "ActionText", "ObjectText"]);
const hasLetter = (value) => /\p{L}/u.test(value);

function isRawText(node) {
	if (node.type === "Literal") return typeof node.value === "string" && hasLetter(node.value);
	return node.type === "TemplateLiteral" && node.quasis.some(({ value }) => hasLetter(value.cooked ?? ""));
}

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
		const reported = new WeakSet();
		const { visitorKeys } = context.sourceCode;

		function visit(node) {
			if (!node) return;
			if (node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "text") return;
			if (isRawText(node) && !reported.has(node)) {
				reported.add(node);
				context.report({ node, messageId: "raw" });
			}
			for (const key of visitorKeys[node.type] ?? []) {
				const child = node[key];
				if (Array.isArray(child)) child.forEach(visit);
				else visit(child);
			}
		}

		return {
			JSXAttribute(node) {
				if (node.name.type === "JSXIdentifier" && textProperties.has(node.name.name)) visit(node.value);
			},
			AssignmentExpression(node) {
				if (isTextProperty(node.left)) visit(node.right);
			},
		};
	},
};

export default { meta: { name: "hephaistos" }, rules: { "no-raw-text": noRawText } };
