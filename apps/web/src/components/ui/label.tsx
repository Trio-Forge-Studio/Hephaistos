import { cn } from "@/lib/utils";

function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    <label
      data-slot="label"
      className={cn("grid gap-1.5 text-[0.925rem] font-medium", className)}
      {...props}
    />
  );
}

export { Label };
