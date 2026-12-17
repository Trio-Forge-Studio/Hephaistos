import { Toggle as TogglePrimitive } from "@base-ui/react/toggle";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const toggleVariants = cva(
  "inline-flex min-h-11 cursor-pointer items-center justify-center whitespace-nowrap disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-[1.2em]",
  {
    variants: {
      variant: {
        // Text over a picture: the pressed one turns spark.
        default: "gap-[0.425rem] hover:text-foreground aria-pressed:text-primary",
        // One option of a segmented control.
        segment:
          "rounded-md bg-secondary px-[1em] text-[0.9rem] font-semibold text-secondary-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground focus-visible:outline-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Toggle({
  className,
  variant = "default",
  ...props
}: TogglePrimitive.Props & VariantProps<typeof toggleVariants>) {
  return (
    <TogglePrimitive
      data-slot="toggle"
      className={cn(toggleVariants({ variant, className }))}
      {...props}
    />
  );
}

export { Toggle, toggleVariants };
