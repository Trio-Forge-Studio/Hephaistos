--!strict
local HttpService = game:GetService("HttpService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

return function(): ()
	local tests = ReplicatedStorage.TS
	local Jest = require(ReplicatedStorage.rbxts_include.node_modules["@rbxts-js"].Jest)
	local config = HttpService:JSONEncode({ testMatch = { "**/*.spec" } })
	local ok, output = Jest.runCLI(tests, { ci = true, config = config }, { tests }):await()
	assert(ok, `runCLI rejected: {output}`)

	local result = output.results
	local suites = {}
	for _, suite in result.testResults do
		table.insert(suites, {
			testFilePath = tostring(suite.testFilePath),
			failureMessage = suite.failureMessage,
			testResults = suite.testResults,
		})
	end
	print("@jest " .. HttpService:JSONEncode({
		success = result.success,
		numPassedTests = result.numPassedTests,
		numFailedTests = result.numFailedTests,
		numTotalTests = result.numTotalTests,
		testResults = suites,
	}))
	print("@done")
	if not result.success or result.numTotalTests == 0 then
		error(`{result.numFailedTests} of {result.numTotalTests} tests failed`)
	end
end
