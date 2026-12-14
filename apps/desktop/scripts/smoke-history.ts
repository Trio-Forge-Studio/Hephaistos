import { DatabaseSync } from "node:sqlite";

const database = process.argv[2];
if (!database) throw new Error("Missing smoke database path");
const db = new DatabaseSync(database);
const saved = db
  .prepare(
    "SELECT provider, title, (SELECT count(*) FROM turns WHERE threadId = threads.id) AS turns FROM threads ORDER BY provider",
  )
  .all();
if (
  saved.length !== 2 ||
  saved[0]?.provider !== "claude" ||
  saved[0].title !== "Project default" ||
  saved[1]?.provider !== "codex" ||
  saved[1].title !== "Counter updates" ||
  saved.some((thread) => thread.turns !== 1)
)
  throw new Error("Expected one titled thread per provider with exactly one turn each");
const insert = db.prepare(
  "INSERT INTO turns (id, threadId, prompt, createdAt, result) SELECT ?, id, ?, ?, ? FROM threads WHERE title = 'Counter updates'",
);
db.exec("BEGIN");
db.exec(`UPDATE threads SET parentThreadId = (SELECT id FROM threads WHERE provider = 'claude')
  WHERE provider = 'codex'`);
db.exec(`UPDATE turns SET senderThreadId = (SELECT id FROM threads WHERE provider = 'claude')
  WHERE threadId = (SELECT id FROM threads WHERE provider = 'codex')`);
for (let index = 0; index < 120; index++) {
  insert.run(
    "turn-" + index,
    index === 0
      ? "First prompt"
      : index === 119
        ? "Compare with @Project default"
        : "Prompt " + index,
    new Date(index).toISOString(),
    JSON.stringify([
      {
        id: String(index),
        kind: "assistant",
        text:
          index === 119
            ? "**Saved reply 119**\n\n~~~luau\nlocal counter = 1\n~~~\n\n" +
              "For \\(n\\) samples, the mean is\n\n$$\\bar{x} = \\frac{1}{n} \\sum_{i=1}^{n} x_i$$\n\n" +
              '~~~mermaid\nflowchart LR\nA[Samples] --> B["$$\\frac{x}{n}$$"]\nclick A "https://example.org"\n~~~\n\n' +
              "~~~mermaid\nerDiagram\nPLAYER ||--o{ ITEM : owns\n~~~\n\n" +
              "~~~mermaid\nflowchart LR\nA[Missing bracket\n~~~\n\n**Still readable**"
            : "Saved reply " + index,
      },
      ...(index === 0 || index === 119
        ? [
            {
              id: "usage-" + index,
              kind: "usage",
              text: "Turn usage",
              usage: { input: index === 0 ? 30 : 50, cached: 10, written: 0, output: 5 },
            },
          ]
        : []),
    ]),
  );
}
db.exec("COMMIT");
db.close();
