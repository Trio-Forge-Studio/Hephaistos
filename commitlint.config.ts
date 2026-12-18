// An agent's attribution lines: a co-author trailer naming a coding agent, or a "generated with" line naming one.
const agentAttribution =
  /^co-authored-by:.*\b(claude|anthropic|codex|openai|copilot)\b|generated with\W+(claude|codex)\b/im;

export default {
  extends: ["@commitlint/config-conventional"],
  plugins: [
    {
      rules: {
        "no-agent-attribution": ({ raw }: { raw: string }) => [
          !agentAttribution.test(raw),
          "remove the agent co-author or 'generated with' line",
        ],
      },
    },
  ],
  rules: {
    // A body paragraph is one line. Git and GitHub wrap it for the reader.
    "body-max-line-length": [0],
    "footer-max-line-length": [0],
    "no-agent-attribution": [2, "always"],
  },
};
