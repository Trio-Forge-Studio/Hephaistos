import { Switch } from "@base-ui/react/switch";
import { Dialog } from "@base-ui/react/dialog";
import type { Provider } from "@hephaistos/contracts";
import { X } from "lucide-react";
import codex from "./assets/codex.png";
import claude from "./assets/claude.svg";
export function ProviderMark({ id, size = 20 }: { id: Provider; size?: number }) {
  return (
    <img
      width={size}
      height={size}
      className="shrink-0"
      alt=""
      src={id === "claude" ? claude : codex}
    />
  );
}
export function Close() {
  return (
    <Dialog.Close className="icon" aria-label="Close">
      <X size={17} />
    </Dialog.Close>
  );
}

export function Toggle({
  label,
  checked,
  set,
}: {
  label: string;
  checked: boolean;
  set: (on: boolean) => void;
}) {
  return (
    <Switch.Root className="switch" aria-label={label} checked={checked} onCheckedChange={set}>
      <Switch.Thumb className="block size-3.5 rounded-full bg-canvas transition-transform data-checked:translate-x-3" />
    </Switch.Root>
  );
}
