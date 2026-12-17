import { cn } from "@/lib/utils";

/** The mono label with a square bullet that opens each section. */
export function Eyebrow({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      className={cn(
        "flex items-center gap-[0.7em] font-mono text-[0.8rem]/[1.5] font-medium text-primary before:size-[0.5em] before:bg-current before:content-['']",
        className,
      )}
      {...props}
    />
  );
}
