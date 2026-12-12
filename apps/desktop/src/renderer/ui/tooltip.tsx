import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";

export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;

export function TooltipContent({ children }: { children: React.ReactNode }) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner side="right" sideOffset={6} className="isolate z-50">
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className="max-w-xs rounded-md border border-edge bg-panel px-3 py-2 text-xs leading-5 text-ink shadow-xl transition-opacity data-ending-style:opacity-0 data-starting-style:opacity-0"
        >
          {children}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}
