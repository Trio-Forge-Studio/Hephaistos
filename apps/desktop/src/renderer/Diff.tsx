export function Diff({ text }: { readonly text: string }) {
  return (
    <pre className="select-text">
      {Array.from(text.matchAll(/^.+$/gm), ({ 0: line, index: offset }) => (
        <div
          key={offset}
          className={
            line.startsWith("+")
              ? "bg-success/10 text-success"
              : line.startsWith("-")
                ? "bg-danger/10 text-danger"
                : line.startsWith("@@")
                  ? "text-ember"
                  : ""
          }
        >
          {line}
        </div>
      ))}
    </pre>
  );
}
