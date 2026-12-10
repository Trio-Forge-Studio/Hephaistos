// Loaded with `node --require` in front of the compiler.
// When the process ends, it writes its CPU time and its peak memory to the file named by E2_USAGE_FILE.
const { writeFileSync } = require("node:fs");

process.on("exit", () => {
	const file = process.env.E2_USAGE_FILE;
	if (file) writeFileSync(file, JSON.stringify(process.resourceUsage()));
});
