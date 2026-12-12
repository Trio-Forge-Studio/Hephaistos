import { Select as SelectPrimitive } from "@base-ui/react/select";
import type { ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";

type SelectProps<T extends string> = {
  label: string;
  value: T;
  items: { value: T; label: ReactNode }[];
  onValueChange: (value: T) => void;
  disabled?: boolean;
  variant?: "default" | "ghost";
};

export function Select<T extends string>({
  label,
  value,
  items,
  onValueChange,
  disabled,
  variant = "default",
}: SelectProps<T>) {
  return (
    <SelectPrimitive.Root<T>
      items={items}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
    >
      <SelectPrimitive.Trigger
        data-slot="select-trigger"
        data-variant={variant}
        aria-label={label}
        className="flex h-8 min-w-0 max-w-60 items-center justify-between gap-2 rounded-md border border-edge bg-panel px-2.5 text-[13px] font-medium whitespace-nowrap text-panel-ink hover:bg-raised hover:text-raised-ink data-popup-open:bg-raised data-[variant=ghost]:border-transparent data-[variant=ghost]:bg-transparent data-[variant=ghost]:px-1.5 data-[variant=ghost]:hover:bg-raised"
      >
        <SelectPrimitive.Value className="truncate" />
        <SelectPrimitive.Icon render={<ChevronDown size={14} className="text-muted" />} />
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Positioner
          alignItemWithTrigger={false}
          align="start"
          sideOffset={5}
          className="isolate z-50"
        >
          <SelectPrimitive.Popup
            data-slot="select-content"
            className="max-h-(--available-height) min-w-[max(10rem,var(--anchor-width))] overflow-y-auto rounded-lg border border-edge bg-panel p-1 text-[13px] text-panel-ink shadow-xl outline-none"
          >
            <SelectPrimitive.List>
              {items.map((item) => (
                <SelectPrimitive.Item
                  data-slot="select-item"
                  key={item.value}
                  value={item.value}
                  className="relative flex cursor-pointer items-center rounded-md py-1.5 pr-8 pl-2 outline-none select-none data-highlighted:bg-raised"
                >
                  <SelectPrimitive.ItemText className="max-w-80 truncate">
                    {item.label}
                  </SelectPrimitive.ItemText>
                  <SelectPrimitive.ItemIndicator className="absolute right-2 text-panel-ink">
                    <Check size={14} />
                  </SelectPrimitive.ItemIndicator>
                </SelectPrimitive.Item>
              ))}
            </SelectPrimitive.List>
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
