import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";

export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;

type Side = "top" | "right" | "bottom" | "left";

export function TooltipContent({
  children,
  side = "right",
}: {
  children: React.ReactNode;
  side?: Side;
}) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner side={side} sideOffset={6} className="isolate z-50">
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className="dropdown-glass max-w-xs rounded-md px-3 py-2 text-xs leading-5 transition-opacity data-ending-style:opacity-0 data-starting-style:opacity-0"
        >
          {children}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}

export function Hint({
  label,
  side = "bottom",
  children,
}: {
  label: string;
  side?: Side;
  children: React.ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger delay={300} render={children} />
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  );
}
