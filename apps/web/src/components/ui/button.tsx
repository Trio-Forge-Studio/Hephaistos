import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

// Links use `buttonVariants` on an `<a>`. `Button` is for actions.
const buttonVariants = cva(
  "inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-[0.6em] font-semibold motion-safe:transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-[1.2em]",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-foreground hover:text-primary-foreground",
        inverse: "bg-foreground text-primary-foreground hover:bg-primary",
        secondary: "bg-secondary text-secondary-foreground hover:bg-white/20",
        link: "hover:text-primary",
        icon: "rounded-md hover:text-primary",
      },
      size: {
        default: "rounded-md px-[1.35em] py-[0.75em]",
        inline: "",
        icon: "size-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
